import { openai } from "@ai-sdk/openai";
import { isStepCount, jsonSchema, streamText, tool, toUIMessageStream, type ModelMessage, type ToolSet, type UIMessageStreamWriter } from "ai";
import { HIGH_VALUE_THRESHOLD, type Stated } from "@twiggy/contracts";
import { asksForAChange, decideApproval, extractConstraints, type GateState, type PendingPreview, type SessionConstraints } from "./guards";
import { TwiggyMcp, type McpCallResult } from "./mcp-client";
import { costUsd } from "./pricing";
import { buildInstructions } from "./prompt";

/** Code-owned conversation state. Persisted server-side; never written by the model. */
export type GenieState = GateState & {
  constraints: SessionConstraints;
  history: ModelMessage[];
};

export const initialState = (): GenieState => ({ turn: 0, constraints: { avoid_allergens: [] }, history: [] });

export type ToolTrace = { name: string; input: unknown; ok: boolean; code?: string; ms: number; blocked?: boolean };
export type TurnResult = {
  text: string;
  toolCalls: ToolTrace[];
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number | null;
  latencyMs: number;
  deterministic: boolean;
  /** llm = model turn; high_value_recheck = code asked to re-confirm > ₹2,000; which_order = code asked which open bill the yes was for; placed = code placed a confirmed order. */
  kind: "llm" | "high_value_recheck" | "which_order" | "placed";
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
const HOW_TO_CONFIRM_SEVERAL = "These are separate orders. Reply **yes to both**, or **yes** with a restaurant's name to place just that one.";
type Plate = { restaurant: { id: string; name: string } | null; items: { dish_id: string; name: string; quantity: number }[] };
/** The cart as this turn sees it: every plate, and which restaurants the turn changed. */
type TurnCart = { plates: Plate[]; touched: Set<string>; /** Restaurants billed this turn. */ billed: Set<string>; };
const plates = (cart: Plate & { other_orders?: Plate[] }): Plate[] => [cart, ...(cart.other_orders ?? [])].filter((p) => p.restaurant && p.items.length);
const toPending = (b: any, turn: number): PendingPreview => ({ confirmation_id: b.confirmation_id, total: b.total, requires_high_value_ack: b.requires_high_value_ack, turn, restaurant: b.restaurant.name, restaurant_id: b.restaurant.id });
/** Restaurants this turn changed that still have dishes but no up-to-date bill. */
const unbilled = (c: TurnCart, s: GenieState) =>
  c.plates.map((p) => p.restaurant!.id).filter((id) => c.touched.has(id) && !s.pendings?.some((b) => b.restaurant_id === id && b.turn === s.turn));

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
      s.highValueAsked = { turn: s.turn, confirmation_ids: gate.confirmation_ids };
      s.pendings = s.pendings?.filter((p) => gate.confirmation_ids.includes(p.confirmation_id)).map((p) => ({ ...p, turn: s.turn }));
      const text = `Just to double-check: ${gate.confirmation_ids.length > 1 ? "together these orders come" : "this order comes"} to **₹${gate.total}**, which is above ₹${HIGH_VALUE_THRESHOLD}. Are you sure you want to place ${gate.confirmation_ids.length > 1 ? "them" : "it"}? Reply **yes** again to confirm, or tell me what to change.`;
      return this.deterministicReply(userText, text, started, "high_value_recheck", writer);
    }
    if (gate.action === "ask_which") {
      s.pendings = s.pendings!.filter((p) => p.turn === s.turn - 1).map((p) => ({ ...p, turn: s.turn }));
      s.whichAskedTurn = s.turn;
      const text = `You have ${s.pendings.length} bills open: ${s.pendings.map((p) => `**${p.restaurant}** (₹${p.total})`).join(" and ")}. Which should I place? Say the restaurant's name, or **both**.`.replace("**both**", s.pendings.length > 2 ? "**all**" : "**both**");
      return this.deterministicReply(userText, text, started, "which_order", writer);
    }
    if (gate.action === "none") {
      // Any other message retires every open bill; ordering then needs a fresh preview and a fresh yes.
      s.pendings = undefined;
      s.highValueAsked = undefined;
    }

    // ---------- Fast path: the user confirmed, so code (not the model) places exactly the previewed order ----------
    let placeFailure: string | undefined;
    if (gate.action === "place") {
      const placed = await this.placeConfirmed(gate.confirmation_ids, gate.high_value_ack, userText, started, writer);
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
    const startQty = new Map<string, number>(cart.ok ? plates(cart.data).flatMap((p) => p.items.map((i) => [i.dish_id, i.quantity] as const)) : []);
    const turnCart: TurnCart = { plates: cart.ok ? plates(cart.data) : [], touched: new Set(), billed: new Set() };
    const tools = this.buildTools(traces, startQty, turnCart, writer);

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
      s.pendings = undefined; // that question, not the bill, is what the next "yes" answers
    } else if (unbilled(turnCart, s).length && !traces.some((t) => t.code === "OVER_USER_LIMIT")) {
      const extra = await this.autoPreview(tools, writer);
      if (extra) {
        text = `${text}\n\n${extra}`;
        s.history.push({ role: "assistant", content: extra });
      }
    }
    if (!text.trim() && !s.pendings?.length) {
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

  /** Allergies and a diet from the chat, sent with every bill: they may have been said after the dish was added. */
  private said(): Stated {
    const { avoid_allergens, diet } = this.state.constraints;
    return { ...(avoid_allergens.length ? { avoid_allergens } : {}), ...(diet ? { diet } : {}) };
  }

  /** Runs the guarded preview_order and returns the preview as text, or null if there is nothing to preview. */
  private async autoPreview(tools: ToolSet, writer?: UIMessageStreamWriter): Promise<string | null> {
    const toolCallId = `preview-${this.state.turn}`;
    writer?.write({ type: "tool-input-available", toolCallId, toolName: "preview_order", input: {} });
    const p = (await tools.preview_order!.execute!({}, { toolCallId, messages: [] } as never)) as any;
    writer?.write({ type: "tool-output-available", toolCallId, output: p });
    if (p.error) return p.error.code === "CART_EMPTY" ? null : p.error.message;
    const bills = (p.bills ?? [p]) as any[];
    const lines = bills.map((b) => {
      const items = b.items.map((i: { quantity: number; name: string; line_total: number }) => `${i.quantity} × ${i.name} (₹${i.line_total})`).join(", ");
      return `**Order preview**, ${b.restaurant.name}: ${items}. Total **₹${b.total}**, about ${b.eta_min} min, to ${b.deliver_to.line}.`;
    });
    const text = `${lines.join("\n\n")} ${(this.state.pendings?.length ?? 0) > 1 ? HOW_TO_CONFIRM_SEVERAL : "Reply **yes** to place the order."}`;
    if (writer) this.writeText(writer, `preview-text-${this.state.turn}`, text);
    return text;
  }

  private writeText(writer: UIMessageStreamWriter, id: string, text: string) {
    writer.write({ type: "text-start", id });
    writer.write({ type: "text-delta", id, delta: text });
    writer.write({ type: "text-end", id });
  }

  /** Places each confirmed bill in turn. Bills the user did not confirm stay open, restated at the end so the next yes is about them. */
  private async placeConfirmed(ids: string[], high_value_ack: boolean, userText: string, started: number, writer?: UIMessageStreamWriter): Promise<{ result: TurnResult } | { failure: string }> {
    const s = this.state;
    const bills = (s.pendings ?? []).filter((p) => ids.includes(p.confirmation_id));
    const waiting = (s.pendings ?? []).filter((p) => !ids.includes(p.confirmation_id));
    const traces: ToolTrace[] = [], placed: any[] = [], failed: string[] = [];
    for (const { confirmation_id, restaurant } of bills) {
      const input = { confirmation_id, high_value_ack, idempotency_key: `${this.opts.conversationId ?? "genie"}:${confirmation_id}` };
      const toolCallId = `place-${confirmation_id.slice(-8)}`;
      writer?.write({ type: "tool-input-available", toolCallId, toolName: "place_order", input });
      const t0 = Date.now();
      const r = await this.mcp.call("place_order", input);
      writer?.write({ type: "tool-output-available", toolCallId, output: r.ok ? r.data : { error: r.error } });
      traces.push({ name: "place_order", input, ok: r.ok, code: r.ok ? undefined : r.error.code, ms: Date.now() - t0 });
      if (r.ok) {
        placed.push(r.data);
        writer?.write({ type: "data-order", id: `order-${r.data.order_id}`, data: r.data });
      } else failed.push(`${restaurant}: ${r.error.code}: ${r.error.message}`);
    }
    s.highValueAsked = undefined;
    s.pendings = undefined;
    if (!placed.length) return { failure: failed.join("\n") };
    // Orders still waiting get a fresh bill in this message, so the next yes (or the card's button) is about what is on screen.
    const fresh: any[] = [];
    for (const { restaurant_id, restaurant } of waiting) {
      const r = await this.mcp.call("preview_order", { restaurant_id, ...this.said() });
      if (r.ok) fresh.push(r.data);
      else failed.push(`${restaurant}: ${r.error.message}`);
    }
    const open = fresh.map((b) => toPending(b, s.turn));
    if (open.length) s.pendings = open;
    // Limits belonged to these orders; allergens and diet stay for the whole conversation.
    if (!open.length) s.constraints = { avoid_allergens: s.constraints.avoid_allergens, diet: s.constraints.diet };
    writer?.write({ type: "data-cart", id: "cart", data: null, transient: true });
    const text = [
      ...placed.map((o) => {
        const items = o.items.map((i: { quantity: number; name: string }) => `${i.quantity} × ${i.name}`).join(", ");
        return `Done! Order **${o.order_id}** is placed with **${o.restaurant.name}**: ${items}. Total **₹${o.total}**, arriving in about **${o.eta_min} min** at ${o.deliver_to.line}, ${o.deliver_to.city}.`;
      }),
      ...(failed.length ? [`**Not** placed, and still on your plate: ${failed.join(" ")} Ask me for a new bill to try again.`] : []),
      open.length
        ? `Still open: ${open.map((p) => `**${p.restaurant}** for ₹${p.total}`).join(" and ")}. ${open.length > 1 ? HOW_TO_CONFIRM_SEVERAL : "Reply **yes** to place that one too."}`
        : "I'll show live updates here; you can cancel while it's still being accepted.",
    ].join("\n\n");
    const res = this.deterministicReply(userText, text, started, "placed", writer);
    for (const b of fresh) writer?.write({ type: "data-preview", id: `preview-${b.restaurant.id}`, data: b });
    // Keep only this confirmation in the model's history: old add-to-cart calls and bills make it believe the emptied cart is still
    // full. Orders still waiting are in the live cart, which the instructions list every turn.
    s.history = s.history.slice(-2);
    return { result: { ...res, toolCalls: traces, placedOrderId: placed[0].order_id } };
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
  private buildTools(traces: ToolTrace[], startQty: Map<string, number>, cart: TurnCart, writer?: UIMessageStreamWriter): ToolSet {
    const s = this.state;
    const tools: ToolSet = {};
    const nudged = new Set<string>();
    const found: { query: string; restaurants: Set<string> }[] = []; // dish searches made this turn
    // get_profile is injected into the instructions; place_order is never exposed to the model (code places confirmed orders).
    const hidden = new Set(["get_profile", "place_order"]);
    for (const t of this.mcp.tools) {
      if (hidden.has(t.name)) continue;
      tools[t.name] = tool({
        description: t.description,
        inputSchema: jsonSchema<Record<string, unknown>>(modelSchema(t.name, t.inputSchema) as never),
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
          delete args.diet; // only code sets this, from what the user said
          if (["search_restaurants", "get_menu", "add_to_cart"].includes(t.name) && s.constraints.diet) args.diet = s.constraints.diet;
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

          if (t.name === "preview_order") {
            // One call bills everything this turn is about: the plates it changed or, if it changed none, all of them.
            const ids = args.restaurant_id ? [String(args.restaurant_id)] : [];
            const about = cart.plates.map((p) => p.restaurant!.id).filter((id) => cart.touched.has(id));
            for (const id of about.length ? about : args.restaurant_id ? [] : cart.plates.map((p) => p.restaurant!.id)) if (!ids.includes(id)) ids.push(id);
            // Asked for one bill at a time, the earlier ones stay open: the user sees them all, so one answer must cover them all.
            for (const id of cart.billed) if (!ids.includes(id) && cart.plates.some((p) => p.restaurant!.id === id)) ids.unshift(id);
            const bills: any[] = [];
            for (const restaurant_id of ids.length ? ids : [undefined]) {
              const r = await this.mcp.call("preview_order", { ...(restaurant_id ? { restaurant_id } : {}), ...this.said() });
              if (!r.ok) { s.pendings = undefined; return trace(r); }
              bills.push(r.data);
            }
            // A limit like "under 500" is about what the user spends, so it covers the bills together.
            const total = bills.reduce((sum, b) => sum + b.total, 0), slowest = Math.max(...bills.map((b) => b.eta_min));
            const { max_total, max_eta_min } = s.constraints;
            const over = (message: string) => { s.pendings = undefined; return trace({ ok: false, error: { code: "OVER_USER_LIMIT", message } }, true); };
            if (max_total !== undefined && total > max_total) return over(`Total ₹${total}${bills.length > 1 ? ` across ${bills.length} orders` : ""} exceeds the user's limit of ₹${max_total}. Adjust the cart (fewer/cheaper items) or tell the user nothing fits. A plain yes cannot override it: to go over, they must state a new limit (e.g. "up to ₹${total}") or say "ignore the budget".`);
            if (max_eta_min !== undefined && slowest > max_eta_min) return over(`ETA ${slowest} min exceeds the user's limit of ${max_eta_min} min. Pick something faster or tell the user nothing fits.`);
            s.pendings = bills.map((b) => toPending(b, s.turn));
            s.highValueAsked = undefined;
            for (const b of bills) cart.billed.add(b.restaurant.id);
            for (const b of bills) writer?.write({ type: "data-preview", id: `preview-${b.restaurant.id}`, data: b });
            return trace({ ok: true, data: bills.length === 1 ? bills[0] : { bills, combined_total: total, end_your_reply_with: HOW_TO_CONFIRM_SEVERAL } });
          }

          let r = await this.mcp.call(t.name, args);
          if (t.name === "add_to_cart" && !r.ok && r.error.code === "CART_RESTAURANT_MISMATCH" && !args.separate_order) {
            // Another restaurant's dish becomes a second order beside the first; nothing is dropped. If this same request already put
            // dishes in from a restaurant that sells it too, suggest that one once, since one order is simpler than two.
            const id = String(args.dish_id), here = (r.error.same_dish_here as string[] | undefined)?.length;
            if (!here || !cart.touched.size || nudged.has(id)) r = await this.mcp.call(t.name, { ...args, separate_order: true });
            else nudged.add(id);
          }

          if (r.ok && CART_TOOLS.has(t.name)) {
            const home = (list: Plate[]) => list.find((p) => p.items.some((i) => i.dish_id === args.dish_id))?.restaurant?.id;
            const now = plates(r.data), id = home(now) ?? home(cart.plates);
            cart.plates = now;
            if (id) cart.touched.add(id);
            s.pendings = undefined;
            s.highValueAsked = undefined;
            writer?.write({ type: "data-cart", id: "cart", data: r.data, transient: true });
          }
          if (r.ok && t.name === "search_restaurants") {
            const data = compactForModel(t.name, r.data), query = String(args.query ?? "").toLowerCase().trim();
            const restaurants = new Set<string>(r.data.results.filter((x: any) => x.matching_dishes.length).map((x: any) => x.restaurant.id));
            if (query && restaurants.size) {
              const apart = found.find((f) => f.query !== query && ![...f.restaurants].some((id) => restaurants.has(id)));
              found.push({ query, restaurants });
              if (apart)
                data.note = `${data.note ? `${data.note} ` : ""}No restaurant here has both "${apart.query}" and "${query}". If the user asked to order both, do NOT ask which comes first: call add_to_cart for each now (the second becomes a separate order with its own bill), then preview_order once.`;
            }
            // A search for a restaurant's name shows only a few of its dishes, which is easily mistaken for the menu.
            const named = query && r.data.results.find((x: any) => query.includes(x.restaurant.name.toLowerCase()));
            if (named) data.note = `${data.note ? `${data.note} ` : ""}These are only some of the dishes at ${named.restaurant.name}. If the user asked for its menu, call get_menu with ${named.restaurant.id} now.`;
            return trace({ ok: true, data });
          }
          return trace(r.ok ? { ok: true, data: compactForModel(t.name, r.data) } : r);
        },
      });
    }
    return tools;
  }
}

/** Hides what code fills in from the chat. A model that guesses a diet misreads its own search results. */
function modelSchema(tool: string, schema: unknown): unknown {
  const { properties } = schema as { properties?: Record<string, unknown> };
  if (!properties) return schema;
  const kept = Object.fromEntries(Object.entries(properties).filter(([k]) => k !== "diet" && !(tool === "preview_order" && k === "avoid_allergens")));
  return { ...(schema as object), properties: kept };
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
    return { restaurant: rest(data.restaurant), dish_count: data.dishes.length,
      note: `If the user asked to see this menu, list all ${data.dishes.length} dishes, one short line each with name and price. Do not pick highlights and do not merge sizes or prices into ranges.`,
      dishes: data.dishes.map(dish), ...(data.hidden_unsafe_count ? { hidden_unsafe_count: data.hidden_unsafe_count } : {}) };
  }
  if (name === "get_order_history") {
    return { favourites: data.favourites, orders: data.orders.map((o: any) => ({ order_id: o.order_id, status: o.status, restaurant: o.restaurant.name, total: o.total, items: o.items.map((i: any) => `${i.quantity}x ${i.name}`) })) };
  }
  return data;
}
