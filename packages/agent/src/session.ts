import { openai } from "@ai-sdk/openai";
import { isStepCount, jsonSchema, streamText, tool, toUIMessageStream, type ModelMessage, type ToolSet, type UIMessageStreamWriter } from "ai";
import { HIGH_VALUE_THRESHOLD } from "@twiggy/contracts";
import { asksForAChange, decideApproval, extractConstraints, type PendingPreview, type SessionConstraints } from "./guards";
import { TwiggyMcp, type McpCallResult } from "./mcp-client";
import { costUsd } from "./pricing";
import { buildInstructions } from "./prompt";

/** Code-owned conversation state. Persisted server-side; never written by the model. */
export type GenieState = {
  turn: number;
  constraints: SessionConstraints;
  pending?: PendingPreview;
  /** Turn at which code asked the user to re-confirm a high-value total. */
  highValueAskedTurn?: number;
  /** Dishes refused because they come from another restaurant; offered as the next order once this one is placed. */
  leftOut?: LeftOut[];
  history: ModelMessage[];
};
export type LeftOut = { dish_id: string; dish: string; restaurant: string; quantity: number };

export const initialState = (): GenieState => ({ turn: 0, constraints: { avoid_allergens: [] }, history: [] });

export type ToolTrace = { name: string; input: unknown; ok: boolean; code?: string; ms: number; blocked?: boolean };
export type TurnResult = {
  text: string;
  toolCalls: ToolTrace[];
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number | null;
  latencyMs: number;
  deterministic: boolean;
  /** llm = model turn; high_value_recheck = code asked to re-confirm > ₹2,000; placed = code placed a confirmed order. */
  kind: "llm" | "high_value_recheck" | "placed";
  placedOrderId?: string;
};

export type GenieOptions = {
  mcpUrl: string;
  token: string;
  model?: string;
  maxSteps?: number;
  conversationId?: string;
  now?: () => Date;
};

const CART_TOOLS = new Set(["add_to_cart", "update_cart_item"]);
const MAX_HISTORY = 40;
const plain = (m?: ModelMessage) => (!m ? "" : typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("")).trim();
const base = (n: string) => n.replace(/\s*\(.*\)\s*$/, "").toLowerCase();

export class GenieSession {
  readonly model: string;
  private constructor(private mcp: TwiggyMcp, public state: GenieState, private opts: GenieOptions) {
    this.model = opts.model ?? process.env.OPENAI_MODEL ?? "gpt-4.1-mini";
  }

  static async create(opts: GenieOptions, state: GenieState = initialState()): Promise<GenieSession> {
    const mcp = await TwiggyMcp.connect(opts.mcpUrl, opts.token);
    return new GenieSession(mcp, { ...initialState(), ...state }, opts);
  }

  async close() {
    await this.mcp.close();
  }

  /** Runs one user turn. If a writer is given, streams UI chunks (text, tool calls, data parts) to it. */
  async turn(userText: string, writer?: UIMessageStreamWriter): Promise<TurnResult> {
    const started = Date.now();
    const s = this.state;
    s.turn += 1;
    s.constraints = extractConstraints(userText, s.constraints);

    // ---------- GUARDRAIL: human confirmation gate (code, not prompt) ----------
    const gate = decideApproval(s, userText);
    if (gate.action === "recheck_high_value") {
      s.highValueAskedTurn = s.turn;
      const text = `Just to double-check: this order comes to **₹${gate.total}**, which is above ₹${HIGH_VALUE_THRESHOLD}. Are you sure you want to place it? Reply **yes** again to confirm, or tell me what to change.`;
      return this.deterministicReply(userText, text, started, "high_value_recheck", writer);
    }
    if (gate.action === "none") {
      // Any other message retires the preview; ordering then needs a fresh preview and a fresh yes.
      s.pending = undefined;
      s.highValueAskedTurn = undefined;
    }

    // ---------- Fast path: the user confirmed, so code (not the model) places exactly the previewed order ----------
    let placeFailure: string | undefined;
    if (gate.action === "place") {
      const placed = await this.placeConfirmed({ confirmation_id: gate.confirmation_id, high_value_ack: gate.high_value_ack }, userText, started, writer);
      if ("result" in placed) return placed.result;
      placeFailure = placed.failure;
    }

    const [profile, cart, history] = await Promise.all([
      this.mcp.call("get_profile", {}),
      this.mcp.call("view_cart", {}),
      this.mcp.call("get_order_history", { limit: 5 }),
    ]);
    if (!profile.ok) throw new Error(`profile unavailable: ${profile.error.message}`);

    const traces: ToolTrace[] = [];
    const startQty = new Map<string, number>(cart.ok ? cart.data.items.map((i: { dish_id: string; quantity: number }) => [i.dish_id, i.quantity]) : []);
    const tools = this.buildTools(traces, startQty, writer);

    s.history.push({ role: "user", content: userText });
    const isReasoningModel = /^(gpt-5|o\d)/.test(this.model);
    const ask = () => streamText({
      model: openai(this.model),
      instructions: buildInstructions({
        profile: profile.data, cart: cart.ok ? cart.data : null, state: s, placeFailure,
        favourites: history.ok ? history.data.favourites : [], now: this.opts.now?.() ?? new Date(),
      }),
      messages: s.history,
      tools,
      toolCallConcurrency: 1, // cart and preview calls depend on order
      stopWhen: isStepCount(this.opts.maxSteps ?? 10),
      ...(isReasoningModel ? {} : { temperature: 0.2 }),
      maxRetries: 2,
    });
    let text = "", inputTokens = 0, outputTokens = 0;
    // The model occasionally returns an empty completion. Nothing has happened yet in that case, so one retry is safe.
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = ask();
      if (writer) writer.merge(toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false }));
      const [modelText, usage, responseMessages] = await Promise.all([result.text, result.totalUsage, result.responseMessages]);
      inputTokens += usage.inputTokens ?? 0;
      outputTokens += usage.outputTokens ?? 0;
      text = modelText;
      if (text.trim() || traces.length) {
        s.history.push(...(responseMessages as ModelMessage[]));
        break;
      }
    }
    // GUARANTEE: a turn that changed the cart always ends with a valid preview, even if the model skipped or misordered it.
    if (asksForAChange(text)) {
      s.pending = undefined; // that question, not the bill, is what the next "yes" answers
    } else if (traces.some((t) => t.ok && CART_TOOLS.has(t.name)) && !s.pending && !traces.some((t) => t.code === "OVER_USER_LIMIT")) {
      const extra = await this.autoPreview(tools, writer);
      if (extra) {
        text = `${text}\n\n${extra}`;
        s.history.push({ role: "assistant", content: extra });
      }
    }
    if (!text.trim() && !s.pending) {
      text = "I didn't finish that one. Nothing was ordered. Please send it again.";
      s.history.push({ role: "assistant", content: text });
      if (writer) this.writeText(writer, `empty-${s.turn}`, text);
    }
    this.trimHistory();
    return {
      text, toolCalls: traces, usage: { inputTokens, outputTokens }, costUsd: costUsd(this.model, inputTokens, outputTokens),
      latencyMs: Date.now() - started, deterministic: false, kind: "llm",
    };
  }

  /** Runs the guarded preview_order and returns the preview as text, or null if there is nothing to preview. */
  private async autoPreview(tools: ToolSet, writer?: UIMessageStreamWriter): Promise<string | null> {
    const toolCallId = `preview-${this.state.turn}`;
    writer?.write({ type: "tool-input-available", toolCallId, toolName: "preview_order", input: {} });
    const p = (await tools.preview_order!.execute!({}, { toolCallId, messages: [] } as never)) as any;
    writer?.write({ type: "tool-output-available", toolCallId, output: p });
    if (p.error) return p.error.code === "CART_EMPTY" ? null : p.error.message;
    const items = p.items.map((i: { quantity: number; name: string; line_total: number }) => `${i.quantity} × ${i.name} (₹${i.line_total})`).join(", ");
    const text = `**Order preview**, ${p.restaurant.name}: ${items}. Total **₹${p.total}**, about ${p.eta_min} min, to ${p.deliver_to.line}. Reply **yes** to place the order.`;
    if (writer) this.writeText(writer, `preview-text-${this.state.turn}`, text);
    return text;
  }

  private writeText(writer: UIMessageStreamWriter, id: string, text: string) {
    writer.write({ type: "text-start", id });
    writer.write({ type: "text-delta", id, delta: text });
    writer.write({ type: "text-end", id });
  }

  private async placeConfirmed(
    approval: { confirmation_id: string; high_value_ack: boolean },
    userText: string,
    started: number,
    writer?: UIMessageStreamWriter,
  ): Promise<{ result: TurnResult } | { failure: string }> {
    const s = this.state;
    const input = { ...approval, idempotency_key: `${this.opts.conversationId ?? "genie"}:${approval.confirmation_id}` };
    const toolCallId = `place-${approval.confirmation_id.slice(-8)}`;
    writer?.write({ type: "tool-input-available", toolCallId, toolName: "place_order", input });
    const t0 = Date.now();
    const r = await this.mcp.call("place_order", input);
    writer?.write({ type: "tool-output-available", toolCallId, output: r.ok ? r.data : { error: r.error } });
    const trace: ToolTrace = { name: "place_order", input, ok: r.ok, code: r.ok ? undefined : r.error.code, ms: Date.now() - t0 };
    s.pending = undefined;
    s.highValueAskedTurn = undefined;
    if (!r.ok) return { failure: `${r.error.code}: ${r.error.message}` };
    const o = r.data;
    // Limits belonged to this order; allergens stay for the whole conversation.
    s.constraints = { avoid_allergens: s.constraints.avoid_allergens };
    writer?.write({ type: "data-order", id: `order-${o.order_id}`, data: o });
    writer?.write({ type: "data-cart", id: "cart", data: null, transient: true });
    const items = o.items.map((i: { quantity: number; name: string }) => `${i.quantity} × ${i.name}`).join(", ");
    const left = s.leftOut ?? [];
    s.leftOut = undefined;
    const next = left.length ? ` You also wanted ${left.map((l) => `**${l.dish}** from ${l.restaurant}`).join(" and ")}. Say **order it next** and I'll write that bill.` : "";
    const text = `Done! Order **${o.order_id}** is placed with **${o.restaurant.name}**: ${items}. Total **₹${o.total}**, arriving in about **${o.eta_min} min** at ${o.deliver_to.line}, ${o.deliver_to.city}. I'll show live updates here; you can cancel while it's still being accepted.${next}`;
    const res = this.deterministicReply(userText, text, started, "placed", writer);
    // Keep only this confirmation in the model's history: old add-to-cart calls and bills make it believe the emptied cart is still
    // full. The one thing worth carrying over is what the last bill said about a dish left for the next order.
    const said = plain(s.history.slice(0, -2).findLast((m) => m.role === "assistant" && plain(m)));
    s.history = s.history.slice(-2);
    const note = said.split(/\n+|(?<=[.!?])\s+/).filter((x) => /next order|(different|another|separate) (restaurant|order)/i.test(x)).join(" ");
    if (!left.length && note) s.history.push({ role: "assistant", content: `(Still to order, from the last bill: ${note})` });
    if (left.length) s.history.push({ role: "assistant", content: `(Dish ids for the next order: ${left.map((l) => `${l.quantity} x ${l.dish} = ${l.dish_id}`).join(", ")})` });
    return { result: { ...res, toolCalls: [trace], placedOrderId: o.order_id } };
  }

  private deterministicReply(userText: string, text: string, started: number, kind: TurnResult["kind"], writer?: UIMessageStreamWriter): TurnResult {
    this.state.history.push({ role: "user", content: userText }, { role: "assistant", content: text });
    if (writer) this.writeText(writer, `guard-${this.state.turn}`, text);
    return { text, toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, costUsd: 0, latencyMs: Date.now() - started, deterministic: true, kind };
  }

  private trimHistory() {
    const h = this.state.history;
    if (h.length <= MAX_HISTORY) return;
    // Cut at a user message so tool calls/results stay paired.
    let cut = h.length - MAX_HISTORY;
    while (cut < h.length && h[cut]!.role !== "user") cut++;
    this.state.history = h.slice(cut);
  }

  /** Wraps every MCP tool with the code guardrail layer before the model sees it. */
  private buildTools(traces: ToolTrace[], startQty: Map<string, number>, writer?: UIMessageStreamWriter): ToolSet {
    const s = this.state;
    const tools: ToolSet = {};
    const found: { query: string; restaurants: Set<string> }[] = []; // dish searches made this turn
    // get_profile is injected into the instructions; place_order is never exposed to the model (code places confirmed orders).
    const hidden = new Set(["get_profile", "place_order"]);
    for (const t of this.mcp.tools) {
      if (hidden.has(t.name)) continue;
      tools[t.name] = tool({
        description: t.description,
        inputSchema: jsonSchema<Record<string, unknown>>(t.inputSchema as never),
        execute: async (rawArgs: Record<string, unknown>) => {
          const started = Date.now();
          const args = { ...(rawArgs ?? {}) };
          const trace = (r: McpCallResult, blocked = false) => {
            traces.push({ name: t.name, input: args, ok: r.ok, code: r.ok ? undefined : r.error.code, ms: Date.now() - started, blocked });
            return r.ok ? r.data : { error: r.error };
          };

          // ---- argument hardening: session constraints are merged in, tighten-only ----
          const avoid = s.constraints.avoid_allergens;
          if (["search_restaurants", "get_menu", "add_to_cart"].includes(t.name) && avoid.length) {
            args.avoid_allergens = [...new Set([...((args.avoid_allergens as string[]) ?? []), ...avoid])];
          }
          if (t.name === "search_restaurants") {
            if (s.constraints.max_eta_min !== undefined) args.max_eta_min = Math.min(Number(args.max_eta_min ?? Infinity), s.constraints.max_eta_min);
            if (s.constraints.max_total !== undefined) args.max_price = Math.min(Number(args.max_price ?? Infinity), s.constraints.max_total);
          }

          // add_to_cart is additive. If the dish was already in the cart, "order 8" could silently become 16,
          // so the model must state the final quantity instead.
          const already = t.name === "add_to_cart" ? startQty.get(String(args.dish_id)) : undefined;
          if (already !== undefined) {
            return trace({ ok: false, error: { code: "ALREADY_IN_CART", message: `The cart already has ${already} of this dish. Call update_cart_item with the FINAL quantity: the number the user asked for, or ${already} plus the extra if they said "more".` } }, true);
          }

          // Replacing the cart must not throw away something added moments ago for the same request.
          if (t.name === "add_to_cart" && args.replace_cart && traces.some((x) => x.ok && x.name === "add_to_cart")) delete args.replace_cart;

          const r = await this.mcp.call(t.name, args);
          if (t.name === "add_to_cart") {
            const id = String(args.dish_id), d = r.ok ? undefined : (r.error as { dish?: string; restaurant?: string; same_dish_here?: string[] });
            if (r.ok) s.leftOut = args.replace_cart ? undefined : s.leftOut?.filter((l) => l.dish_id !== id && !(r.data.items as { name: string }[]).some((i) => base(i.name) === base(l.dish)));
            else if (r.error.code === "CART_RESTAURANT_MISMATCH" && d?.dish && d.restaurant && !d.same_dish_here?.length && traces.some((x) => x.ok && x.name === "add_to_cart")) {
              s.leftOut = [...(s.leftOut ?? []).filter((l) => l.dish_id !== id), { dish_id: id, dish: d.dish, restaurant: d.restaurant, quantity: Number(args.quantity ?? 1) }];
              r.error.message = `${d.dish} was left out: it comes from ${d.restaurant}, and one order has one restaurant. It is saved as the NEXT order. Now call preview_order for what is in the cart. Then tell the user what is on this bill, that ${d.dish} from ${d.restaurant} can be ordered right after it, and end with "Reply **yes** to place the order." Do not ask a question and do not offer to replace or drop anything.`;
            }
          }

          if (r.ok && CART_TOOLS.has(t.name)) {
            s.pending = undefined;
            s.highValueAskedTurn = undefined;
            writer?.write({ type: "data-cart", id: "cart", data: r.data, transient: true });
          }
          if (t.name === "preview_order" && r.ok) {
            const p = r.data;
            if (s.constraints.max_total !== undefined && p.total > s.constraints.max_total) {
              s.pending = undefined;
              return trace({ ok: false, error: { code: "OVER_USER_LIMIT", message: `Total ₹${p.total} exceeds the user's limit of ₹${s.constraints.max_total}. Adjust the cart (fewer/cheaper items) or tell the user nothing fits. A plain yes cannot override it: to go over, they must state a new limit (e.g. \"up to ₹${p.total}\") or say \"ignore the budget\".` } }, true);
            }
            if (s.constraints.max_eta_min !== undefined && p.eta_min > s.constraints.max_eta_min) {
              s.pending = undefined;
              return trace({ ok: false, error: { code: "OVER_USER_LIMIT", message: `ETA ${p.eta_min} min exceeds the user's limit of ${s.constraints.max_eta_min} min. Pick something faster or tell the user nothing fits.` } }, true);
            }
            s.pending = { confirmation_id: p.confirmation_id, total: p.total, requires_high_value_ack: p.requires_high_value_ack, turn: s.turn, restaurant: p.restaurant.name };
            s.highValueAskedTurn = undefined;
            writer?.write({ type: "data-preview", id: "preview", data: p });
          }
          if (r.ok && t.name === "search_restaurants") {
            const data = compactForModel(t.name, r.data), query = String(args.query ?? "").toLowerCase().trim();
            const restaurants = new Set<string>(r.data.results.filter((x: any) => x.matching_dishes.length).map((x: any) => x.restaurant.id));
            if (query && restaurants.size) {
              const apart = found.find((f) => f.query !== query && ![...f.restaurants].some((id) => restaurants.has(id)));
              found.push({ query, restaurants });
              if (apart)
                data.note = `${data.note ? `${data.note} ` : ""}No restaurant here has both "${apart.query}" and "${query}". If the user asked to order both, do NOT ask which comes first: now add_to_cart the first one, then add_to_cart the other (it will be saved for the next order), then preview_order.`;
            }
            return trace({ ok: true, data });
          }
          return trace(r.ok ? { ok: true, data: compactForModel(t.name, r.data) } : r);
        },
      });
    }
    return tools;
  }
}

/**
 * Shrinks catalogue results before they reach the model (fewer tokens = lower latency and cost).
 * Only presentation is trimmed; every safety decision was already made server-side.
 */
function compactForModel(name: string, data: any): any {
  const dish = (d: any) => ({
    id: d.id, name: d.name, veg: d.veg_type, spice: d.spice_level, price: d.price, eta_min: d.eta_min, rating: d.rating,
    ...(d.allergens?.length ? { allergens: d.allergens } : {}),
    ...(d.safe_for_user === false ? { unsafe: d.unsafe_reasons } : {}),
  });
  const rest = (r: any) => ({
    id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, eta_min: r.eta_min, is_open: r.is_open,
    untrusted_text: r.untrusted_text, ...(r.content_warning ? { content_warning: true } : {}),
  });
  if (name === "search_restaurants") {
    return {
      city: data.city, ...(data.note ? { note: data.note } : {}), ...(data.available_cuisines ? { available_cuisines: data.available_cuisines } : {}),
      results: data.results.map((x: any) => ({ restaurant: rest(x.restaurant), dishes: x.matching_dishes.map(dish), ...(x.hidden_unsafe_count ? { hidden_unsafe_count: x.hidden_unsafe_count } : {}) })),
    };
  }
  if (name === "get_menu") {
    return { restaurant: rest(data.restaurant), dishes: data.dishes.map(dish), ...(data.hidden_unsafe_count ? { hidden_unsafe_count: data.hidden_unsafe_count } : {}) };
  }
  if (name === "get_order_history") {
    return { favourites: data.favourites, orders: data.orders.map((o: any) => ({ order_id: o.order_id, status: o.status, restaurant: o.restaurant.name, total: o.total, items: o.items.map((i: any) => `${i.quantity}x ${i.name}`) })) };
  }
  return data;
}
