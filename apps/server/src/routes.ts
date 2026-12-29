import { and, desc, eq } from "drizzle-orm";
import { tables } from "@twiggy/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AddToCartInput, CancelOrderInput, Diet, DomainError, EvalTokenInput, LoginInput, PlaceOrderInput, PreviewOrderInput, ProfileUpdate,
  SearchRestaurantsInput, SetCartInput, SwapItemInput, SignupInput, UpdateCartItemInput, type Stated,
} from "@twiggy/contracts";
import { issueSession, requireUser, SESSION_COOKIE } from "./auth";
import type { AppContext, OrderEventMsg } from "./context";

const DAY = 24 * 3600 * 1000;

export function registerRoutes(app: FastifyInstance, ctx: AppContext) {
  const { users, commerce, catalogue, config } = ctx;
  const user = (req: FastifyRequest) => requireUser(ctx, req);

  app.get("/healthz", async () => {
    await ctx.sql`select 1`;
    return { ok: true };
  });

  // ---------------- auth ----------------
  const authLimit = { rateLimit: { max: 20, timeWindow: "1 minute" } };
  app.post("/api/auth/signup", { config: authLimit }, async (req, reply) => {
    const input = SignupInput.parse(req.body);
    const u = await users.create({
      email: input.email, password: input.password, name: input.name, city: input.city, diet: input.diet,
      allergens: input.allergens, defaultBudget: input.default_budget, addressLine: input.address_line,
    });
    await issueSession(ctx, reply, u.id);
    return users.profile(u.id);
  });

  app.post("/api/auth/login", { config: authLimit }, async (req, reply) => {
    const input = LoginInput.parse(req.body);
    const u = await users.verifyLogin(input.email, input.password);
    await issueSession(ctx, reply, u.id);
    return users.profile(u.id);
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  /** Short-lived bearer the Genie web agent uses to call /mcp on the user's behalf. */
  app.post("/api/auth/agent-token", async (req) => {
    const u = await user(req);
    await users.checkDailyUse(u.id, { perUser: config.GENIE_DAILY_LIMIT_PER_USER, total: config.GENIE_DAILY_LIMIT_TOTAL });
    const { token, expiresAt } = await users.issueToken(u.id, "agent", 15 * 60 * 1000, "genie-web");
    return { token, expires_at: expiresAt.toISOString() };
  });

  /** Test tokens: creates a fresh user with the given profile and returns an MCP bearer token. */
  app.post("/api/eval/token", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!config.EVAL_TOKEN_ENABLED) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "Disabled" } });
    const p = EvalTokenInput.parse(req.body ?? {});
    const u = await users.create({
      name: `Eval ${p.diet} user`, city: p.city, diet: p.diet, allergens: p.allergens, defaultBudget: p.budget, isEvalUser: true,
    });
    const { token } = await users.issueToken(u.id, "eval", config.EVAL_TOKEN_TTL_HOURS * 3600 * 1000, "eval");
    return { token };
  });

  // ---------------- profile & personal MCP tokens ----------------
  app.get("/api/me", async (req) => users.profile((await user(req)).id));
  app.patch("/api/me", async (req) => users.updateProfile((await user(req)).id, ProfileUpdate.parse(req.body)));
  app.get("/api/mcp-info", async () => ({ mcp_url: `${config.PUBLIC_BASE_URL}/mcp` }));
  app.get("/api/me/tokens", async (req) => users.listTokens((await user(req)).id));
  app.post("/api/me/tokens", async (req) => {
    const u = await user(req);
    const { label } = z.object({ label: z.string().max(60).optional() }).parse(req.body ?? {});
    const { token, expiresAt } = await users.issueToken(u.id, "mcp", config.MCP_TOKEN_TTL_DAYS * DAY, label ?? "MCP client");
    return { token, expires_at: expiresAt.toISOString(), mcp_url: `${config.PUBLIC_BASE_URL}/mcp` };
  });
  app.delete("/api/me/tokens/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await users.revokeToken((await user(req)).id, id);
    return { ok: true };
  });

  // ---------------- catalogue ----------------
  const qBool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean().optional());
  const qNum = z.coerce.number().optional();
  app.get("/api/restaurants", async (req) => {
    const u = await user(req);
    const q = z
      .object({
        query: z.string().optional(), cuisine: z.string().optional(), veg_only: qBool, max_price: qNum, min_rating: qNum,
        max_eta_min: qNum, spice_min: qNum, spice_max: qNum, include_closed: qBool, limit: qNum,
        avoid_allergens: z.preprocess((v) => (typeof v === "string" ? v.split(",") : v), z.array(z.string()).optional()),
      })
      .parse(req.query);
    return catalogue.search(await commerce.viewer(u.id), SearchRestaurantsInput.parse(q));
  });
  app.get("/api/restaurants/:id/menu", async (req) => {
    const u = await user(req);
    const { id } = z.object({ id: z.string().regex(/^R\d{3}$/) }).parse(req.params);
    const { include_unsafe } = z.object({ include_unsafe: qBool }).parse(req.query);
    return catalogue.menu(await commerce.viewer(u.id), id, include_unsafe);
  });

  // ---------------- cart ----------------
  app.get("/api/cart", async (req) => commerce.viewCart((await user(req)).id));
  app.post("/api/cart/items", async (req) => {
    const u = await user(req), input = AddToCartInput.parse(req.body);
    const said = await chatSaid(u.id);
    return commerce.addToCart(u.id, { ...input, diet: said.diet ?? input.diet, avoid_allergens: [...(input.avoid_allergens ?? []), ...(said.avoid_allergens ?? [])] });
  });
  app.patch("/api/cart/items/:dishId", async (req) => {
    const { dishId } = req.params as { dishId: string };
    const body = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
    return commerce.updateCartItem((await user(req)).id, UpdateCartItemInput.parse({ dish_id: dishId, ...body }));
  });
  /** Allergies and a diet the user mentioned in chat bind the buttons in the app too. Read here, never taken from the client. */
  const chatSaid = async (userId: string): Promise<Stated> => {
    const { conversations } = tables;
    const [c] = await ctx.db.select({ state: conversations.state }).from(conversations).where(eq(conversations.userId, userId)).orderBy(desc(conversations.updatedAt)).limit(1);
    const parsed = z.object({ genie: z.object({ constraints: z.object({ avoid_allergens: z.array(z.string()), diet: Diet.optional() }) }) }).safeParse(c?.state);
    return parsed.success ? parsed.data.genie.constraints : {};
  };
  const dishParam = z.object({ dishId: z.string().regex(/^D\d{4}$/) });
  app.put("/api/cart", async (req) => {
    const u = await user(req);
    return commerce.setCart(u.id, SetCartInput.parse(req.body).items, await chatSaid(u.id));
  });
  app.get("/api/cart/items/:dishId/swaps", async (req) => {
    const u = await user(req);
    return commerce.swapOptions(u.id, dishParam.parse(req.params).dishId, await chatSaid(u.id));
  });
  app.post("/api/cart/items/:dishId/swap", async (req) => {
    const u = await user(req);
    return commerce.swapItem(u.id, dishParam.parse(req.params).dishId, SwapItemInput.parse(req.body).to, await chatSaid(u.id));
  });
  app.delete("/api/cart", async (req) => {
    const u = await user(req);
    return commerce.clearCart(u.id, PreviewOrderInput.parse(req.query).restaurant_id);
  });

  // ---------------- orders ----------------
  app.post("/api/orders/preview", async (req) => {
    const u = await user(req);
    return commerce.previewOrder(u.id, PreviewOrderInput.parse(req.body ?? {}).restaurant_id, await chatSaid(u.id));
  });
  app.post("/api/orders", async (req) => {
    const u = await user(req);
    const body = PlaceOrderInput.parse({ ...(req.body as object), idempotency_key: (req.headers["idempotency-key"] as string) ?? (req.body as { idempotency_key?: string })?.idempotency_key });
    return commerce.placeOrder(u.id, body);
  });
  app.get("/api/orders", async (req) => commerce.orderHistory((await user(req)).id, 20));
  app.get("/api/orders/:id", async (req) => commerce.getOrder((await user(req)).id, (req.params as { id: string }).id));
  /** Fills the cart from a past order. It never places one: the user still reviews a fresh bill. */
  app.post("/api/orders/:id/reorder", async (req) => {
    const u = await user(req);
    return commerce.reorder(u.id, (req.params as { id: string }).id, await chatSaid(u.id));
  });
  app.post("/api/orders/:id/cancel", async (req) => {
    const u = await user(req);
    const { reason } = z.object({ reason: z.string().max(300).optional() }).parse(req.body ?? {});
    return commerce.cancelOrder(u.id, CancelOrderInput.parse({ order_id: (req.params as { id: string }).id, reason }).order_id, reason);
  });

  // ---------------- live order events (SSE) ----------------
  app.get("/api/events", async (req, reply) => {
    const u = await user(req);
    const { order_id } = z.object({ order_id: z.string().max(100).optional() }).parse(req.query);
    streamEvents(ctx, req, reply, u.id, order_id);
  });
  app.get("/api/orders/:id/events", async (req, reply) => {
    const u = await user(req);
    const id = (req.params as { id: string }).id;
    await commerce.getOrder(u.id, id); // ownership check
    streamEvents(ctx, req, reply, u.id, id);
  });

  // ---------------- Genie conversations (server-side agent state) ----------------
  registerConversationRoutes(app, ctx);
}

function streamEvents(ctx: AppContext, req: FastifyRequest, reply: FastifyReply, userId: string, orderId?: string) {
  for (const [k, v] of Object.entries(reply.getHeaders())) if (v !== undefined) reply.raw.setHeader(k, v as string);
  reply.hijack();
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const send = async (msg: OrderEventMsg) => {
    if (orderId && msg.order_id !== orderId) return;
    const view = await ctx.commerce.getOrder(userId, msg.order_id).catch(() => null);
    reply.raw.write(`event: order\ndata: ${JSON.stringify(view ?? msg)}\n\n`);
  };
  reply.raw.write(`event: ready\ndata: {}\n\n`);
  if (orderId) void ctx.commerce.getOrder(userId, orderId).then((v) => reply.raw.write(`event: order\ndata: ${JSON.stringify(v)}\n\n`)).catch(() => {});
  const listener = (m: OrderEventMsg) => void send(m);
  ctx.orderEvents.on(`user:${userId}`, listener);
  const ping = setInterval(() => reply.raw.write(`: ping\n\n`), 15_000);
  req.raw.on("close", () => {
    clearInterval(ping);
    ctx.orderEvents.off(`user:${userId}`, listener);
  });
}

function registerConversationRoutes(app: FastifyInstance, ctx: AppContext) {
  const { conversations, messages } = tables;
  const user = (req: FastifyRequest) => requireUser(ctx, req);

  const load = async (userId: string, id: string) => {
    const [c] = await ctx.db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
    if (!c) throw new DomainError("NOT_FOUND", "Conversation not found");
    const msgs = await ctx.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt);
    return { id: c.id, state: c.state, messages: msgs.map((m) => m.content) };
  };

  app.post("/api/conversations", async (req) => {
    const u = await user(req);
    const [c] = await ctx.db.insert(conversations).values({ userId: u.id }).returning();
    return { id: c!.id, state: {}, messages: [] };
  });
  app.get("/api/conversations/latest", async (req) => {
    const u = await user(req);
    const [c] = await ctx.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.userId, u.id)).orderBy(desc(conversations.updatedAt)).limit(1);
    if (!c) {
      const [n] = await ctx.db.insert(conversations).values({ userId: u.id }).returning();
      return { id: n!.id, state: {}, messages: [] };
    }
    return load(u.id, c.id);
  });
  app.get("/api/conversations/:id", async (req) => {
    const u = await user(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return load(u.id, id);
  });
  /** Saves the full message list + agent state (called by the Genie backend after each turn). */
  app.put("/api/conversations/:id", { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const u = await user(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({ state: z.record(z.string(), z.unknown()), messages: z.array(z.object({ id: z.string().max(100) }).passthrough()).max(500) })
      .parse(req.body);
    await ctx.db.transaction(async (tx) => {
      const [c] = await tx.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, u.id))).for("update");
      if (!c) throw new DomainError("NOT_FOUND", "Conversation not found");
      await tx.update(conversations).set({ state: body.state, updatedAt: new Date() }).where(eq(conversations.id, id));
      await tx.delete(messages).where(eq(messages.conversationId, id));
      if (body.messages.length) {
        const base = Date.now() - body.messages.length;
        await tx.insert(messages).values(
          body.messages.map((m, i) => ({
            id: `${id}:${m.id}`.slice(0, 200), conversationId: id, role: String((m as { role?: string }).role ?? "user"),
            content: m, createdAt: new Date(base + i),
          })),
        );
      }
    });
    return { ok: true };
  });
}
