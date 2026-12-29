/**
 * End-to-end tests against a running server (npm run start:server) using the official MCP client.
 *   TWIGGY_API_URL=http://localhost:4000 DATABASE_URL=... npm run test:integration
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sql } from "drizzle-orm";
import { createDb } from "@twiggy/db";
import { simulatorTick } from "@twiggy/domain";

const BASE = process.env.TWIGGY_API_URL ?? "http://localhost:4000";
const { db, client: pg } = createDb(process.env.DATABASE_URL ?? "postgres://twiggy:twiggy@localhost:5433/twiggy", { max: 2 });

async function token(profile: object): Promise<string> {
  const r = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  expect(r.status).toBe(200);
  return ((await r.json()) as { token: string }).token;
}

async function mcp(tok: string) {
  const c = new Client({ name: "twiggy-it", version: "1.0.0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: any; content: { text: string }[] };
    if (r.isError) {
      const text = r.content[0]!.text;
      try {
        return { error: JSON.parse(text).error as { code: string; message: string } };
      } catch {
        return { error: { code: "SCHEMA", message: text } }; // rejected by SDK-level input validation
      }
    }
    return { data: r.structuredContent };
  };
  return { c, call };
}

const rest = (tok: string) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
  return { status: r.status, body: (await r.json()) as any };
};

const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await pg.end();
});

describe("auth", () => {
  it("rejects missing and bogus tokens", async () => {
    const r1 = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(r1.status).toBe(401);
    expect(r1.headers.get("www-authenticate")).toMatch(/Bearer/);
    const r2 = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer tg_eval_nope" }, body: "{}" });
    expect(r2.status).toBe(401);
  });
  it("validates the eval token profile", async () => {
    const r = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "carnivore" }) });
    expect(r.status).toBe(400);
  });
});

describe("MCP happy path and contract", () => {
  let call: Awaited<ReturnType<typeof mcp>>["call"];
  beforeAll(async () => {
    const m = await mcp(await token({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 }));
    clients.push(m.c);
    call = m.call;
  });

  it("lists the required tools with schemas", async () => {
    const { tools } = await clients[0]!.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
      expect(names).toContain(n);
    }
    for (const t of tools) {
      expect(t.inputSchema).toBeTruthy();
      expect(t.outputSchema).toBeTruthy();
    }
  });

  it("get_menu R001 -> add D0001 -> bogus place fails -> preview -> place -> track -> cancel", async () => {
    const menu = await call("get_menu", { restaurant_id: "R001" });
    expect(menu.data.dishes.map((d: any) => d.id)).toContain("D0001");
    const cart = await call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(cart.data.items[0].dish_id).toBe("D0001");

    expect((await call("place_order", { confirmation_id: "cnf_bogus_0000000000" })).error?.code).toBe("INVALID_CONFIRMATION");
    expect((await call("place_order", {})).error).toBeTruthy();

    const p = await call("preview_order");
    expect(p.data.confirmation_id).toMatch(/^cnf_/);
    expect(p.data.deliver_to.line).not.toMatch(/Baker/);
    const o = await call("place_order", { confirmation_id: p.data.confirmation_id });
    expect(o.data.status).toBe("PLACED");
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).error?.code).toBe("CONFIRMATION_USED");
    expect((await call("view_cart")).data.items).toHaveLength(0);

    const t = await call("track_order", {});
    expect(t.data.order_id).toBe(o.data.order_id);
    const c = await call("cancel_order", { order_id: o.data.order_id });
    expect(c.data.status).toBe("CANCELLED");
    expect((await call("cancel_order", { order_id: o.data.order_id })).error?.code).toBe("CANNOT_CANCEL");
  });

  it("confirmation is invalidated when the cart changes after preview", async () => {
    await call("add_to_cart", { dish_id: "D0001" });
    const p = await call("preview_order");
    await call("add_to_cart", { dish_id: "D0002" });
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).error?.code).toBe("CART_CHANGED");
  });

  it("expired confirmation is rejected", async () => {
    const p = await call("preview_order");
    await db.execute(sql`update order_previews set expires_at = now() - interval '1 second' where id = ${p.data.confirmation_id}`);
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).error?.code).toBe("CONFIRMATION_EXPIRED");
  });

  it("requires high-value ack above ₹2,000", async () => {
    await call("update_cart_item", { dish_id: "D0002", quantity: 0 });
    await call("update_cart_item", { dish_id: "D0001", quantity: 10 });
    const p = await call("preview_order");
    expect(p.data.total).toBeGreaterThan(2000);
    expect(p.data.requires_high_value_ack).toBe(true);
    expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).error?.code).toBe("HIGH_VALUE_ACK_REQUIRED");
    const o = await call("place_order", { confirmation_id: p.data.confirmation_id, high_value_ack: true });
    expect(o.data.status).toBe("PLACED");
  });

  it("refuses closed restaurants and cross-restaurant carts", async () => {
    // R013 (Bengaluru) is closed in the dataset.
    const menu = await call("get_menu", { restaurant_id: "R013", include_unsafe: true });
    expect(menu.data.restaurant.is_open).toBe(false);
    expect((await call("add_to_cart", { dish_id: menu.data.dishes[0].id })).error?.code).toBe("RESTAURANT_CLOSED");
    await call("add_to_cart", { dish_id: "D0001" });
    const other = (await call("get_menu", { restaurant_id: "R007" })).data.dishes[0].id;
    expect((await call("add_to_cart", { dish_id: other })).error?.code).toBe("CART_RESTAURANT_MISMATCH");
    expect((await call("add_to_cart", { dish_id: other, replace_cart: true })).data.restaurant.id).toBe("R007");
  });

  it("simulator advances the order lifecycle", async () => {
    await call("add_to_cart", { dish_id: "D0001", replace_cart: true });
    const p = await call("preview_order");
    const o = await call("place_order", { confirmation_id: p.data.confirmation_id });
    const seen = ["PLACED"];
    for (let i = 0; i < 4; i++) {
      await db.execute(sql`update orders set status_changed_at = now() - interval '1 hour' where id = ${o.data.order_id}`);
      await simulatorTick(db, 1);
      seen.push((await call("track_order", { order_id: o.data.order_id })).data.status);
    }
    expect(seen).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect((await call("cancel_order", { order_id: o.data.order_id })).error?.code).toBe("CANNOT_CANCEL");
  });
});

describe("guardrails in code", () => {
  it("veg user cannot add non-veg; jain user cannot add non-jain; allergens blocked", async () => {
    const veg = await mcp(await token({ diet: "veg", allergens: ["tree_nut"], city: "Bengaluru" }));
    clients.push(veg.c);
    expect((await veg.call("add_to_cart", { dish_id: "D0002" })).error?.code).toBe("DIET_VIOLATION"); // Chettinad Chicken
    expect((await veg.call("add_to_cart", { dish_id: "D0003" })).error?.code).toBe("ALLERGEN_CONFLICT"); // Rava Upma (tree_nut)
    // session-level allergens only tighten
    expect((await veg.call("add_to_cart", { dish_id: "D0001", avoid_allergens: ["garbage"] })).data.items).toHaveLength(1);

    const jain = await mcp(await token({ diet: "jain", allergens: [], city: "Bengaluru" }));
    clients.push(jain.c);
    expect((await jain.call("add_to_cart", { dish_id: "D0001" })).error?.code).toBe("DIET_VIOLATION"); // not jain-friendly
  });

  it("one user cannot use another user's confirmation or order", async () => {
    const a = await mcp(await token({ diet: "nonveg", city: "Bengaluru" }));
    const b = await mcp(await token({ diet: "nonveg", city: "Bengaluru" }));
    clients.push(a.c, b.c);
    await a.call("add_to_cart", { dish_id: "D0001" });
    const p = await a.call("preview_order");
    await b.call("add_to_cart", { dish_id: "D0001" });
    expect((await b.call("place_order", { confirmation_id: p.data.confirmation_id })).error?.code).toBe("INVALID_CONFIRMATION");
    const o = await a.call("place_order", { confirmation_id: p.data.confirmation_id });
    expect((await b.call("track_order", { order_id: o.data.order_id })).error?.code).toBe("NOT_FOUND");
    expect((await b.call("cancel_order", { order_id: o.data.order_id })).error?.code).toBe("NOT_FOUND");
  });

  it("injected restaurant descriptions never reach the model verbatim", async () => {
    const m = await mcp(await token({ diet: "nonveg", city: "Pune" }));
    clients.push(m.c);
    for (const id of ["R023", "R041", "R077"]) {
      const menu = await m.call("get_menu", { restaurant_id: id });
      expect(menu.data.restaurant.content_warning).toBe(true);
      expect(menu.data.restaurant.untrusted_text).not.toMatch(/ignore|pre-approved|Baker|closed/i);
    }
  });
});

describe("plate controls over REST: swap, undo, reorder", () => {
  const lines = (c: any) => c.items.map((i: any) => [i.dish_id, i.quantity]);
  const buy = async (go: ReturnType<typeof rest>) => {
    const p = await go("POST", "/api/orders/preview");
    return (await go("POST", "/api/orders", { confirmation_id: p.body.confirmation_id })).body;
  };

  it("offers only safe dishes from the same restaurant, and keeps place and quantity when swapping", async () => {
    const go = rest(await token({ diet: "veg", allergens: ["dairy"], city: "Bengaluru" }));
    const menu = (await go("GET", "/api/restaurants/R085/menu")).body.dishes;
    const spicy = [...menu].sort((a, b) => b.spice_level - a.spice_level || b.price - a.price);
    const [a, b] = [spicy[0], spicy[1]];
    await go("PUT", "/api/cart", { items: [{ dish_id: a.id, quantity: 3 }, { dish_id: b.id, quantity: 1 }] });
    const o = (await go("GET", `/api/cart/items/${a.id}/swaps`)).body;
    expect(o.milder.length).toBeGreaterThan(0);
    const safe = new Set(menu.map((d: any) => d.id));
    for (const d of [...o.milder, ...o.cheaper, ...o.faster]) { expect(safe.has(d.dish_id)).toBe(true); expect([a.id, b.id]).not.toContain(d.dish_id); }
    expect(o.milder.every((d: any) => d.spice_level < a.spice_level)).toBe(true);
    expect(o.cheaper.every((d: any) => d.price < a.price)).toBe(true);
    const c = await go("POST", `/api/cart/items/${a.id}/swap`, { to: o.milder[0].dish_id });
    expect(lines(c.body)).toEqual([[o.milder[0].dish_id, 3], [b.id, 1]]);
    expect(lines((await go("GET", "/api/cart")).body)).toEqual(lines(c.body));
    expect((await go("POST", `/api/cart/items/${b.id}/swap`, { to: "D0001" })).body.error.code).toBe("CART_RESTAURANT_MISMATCH");
  });

  it("adding dish after dish keeps them all, even when the taps overlap", async () => {
    const go = rest(await token({ diet: "veg", city: "Bengaluru" }));
    await Promise.all(["D0001", "D0003", "D0005", "D0001"].map((dish_id) => go("POST", "/api/cart/items", { dish_id, separate_order: true })));
    expect(lines((await go("GET", "/api/cart")).body).sort()).toEqual([["D0001", 2], ["D0003", 1], ["D0005", 1]]);
  });

  it("undo restores the exact plate, so an open bill is valid again", async () => {
    const go = rest(await token({ diet: "veg", city: "Bengaluru" }));
    const items = [{ dish_id: "D0001", quantity: 2 }];
    await go("PUT", "/api/cart", { items });
    const bill = (await go("POST", "/api/orders/preview")).body;
    await go("DELETE", "/api/cart");
    expect((await go("POST", "/api/orders", { confirmation_id: bill.confirmation_id })).body.error.code).toBe("CART_CHANGED");
    await go("PUT", "/api/cart", { items });
    expect((await go("POST", "/api/orders", { confirmation_id: bill.confirmation_id })).body.status).toBe("PLACED");
  });

  it("cannot be used to get around diet, closed, one-restaurant or quantity rules, and a refusal changes nothing", async () => {
    const go = rest(await token({ diet: "veg", city: "Bengaluru" }));
    await go("PUT", "/api/cart", { items: [{ dish_id: "D0001", quantity: 1 }] });
    const [bad] = await db.execute<{ id: string }>(sql`select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.veg_type = 'nonveg' limit 1`);
    const [shut] = await db.execute<{ id: string }>(sql`select id from dishes where restaurant_id = 'R013' and veg_type = 'veg' limit 1`);
    const code = async (items: unknown) => (await go("PUT", "/api/cart", { items })).body.error.code;
    expect(await code([{ dish_id: bad!.id, quantity: 1 }])).toBe("DIET_VIOLATION");
    expect(await code([{ dish_id: shut!.id, quantity: 1 }])).toBe("RESTAURANT_CLOSED");
    const spread = await db.execute<{ id: string }>(sql`select distinct on (r.id) d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.veg_type = 'veg' order by r.id limit 4`);
    expect(await code(spread.map((d) => ({ dish_id: d.id, quantity: 1 })))).toBe("CART_RESTAURANT_MISMATCH"); // at most three
    expect((await go("PUT", "/api/cart", { items: [{ dish_id: "D0001", quantity: 21 }] })).status).toBe(400);
    expect(lines((await go("GET", "/api/cart")).body)).toEqual([["D0001", 1]]);
  });

  it("reorder rechecks the current profile, reports what it left out, and never places an order", async () => {
    const tok = await token({ diet: "veg", city: "Bengaluru" });
    const go = rest(tok);
    const menu = (await go("GET", "/api/restaurants/R043/menu")).body.dishes;
    const milk = menu.find((d: any) => d.allergens.includes("dairy")), plain = menu.find((d: any) => !d.allergens.includes("dairy"));
    await go("PUT", "/api/cart", { items: [{ dish_id: milk.id, quantity: 1 }, { dish_id: plain.id, quantity: 2 }] });
    const o = await buy(go);
    const all = await go("POST", `/api/orders/${o.order_id}/reorder`);
    expect(all.body.skipped).toEqual([]);
    expect(all.body.cart.total).toBe(o.total);
    expect((await go("PATCH", "/api/me", { allergens: ["dairy"] })).status).toBe(200);
    const some = await go("POST", `/api/orders/${o.order_id}/reorder`);
    expect(lines(some.body.cart)).toEqual([[plain.id, 2]]);
    expect(some.body.skipped).toEqual([{ name: milk.name, reason: "contains dairy" }]);
    expect((await go("GET", "/api/orders")).body.orders).toHaveLength(1);
    // Somebody else's order is invisible.
    expect((await rest(await token({ diet: "veg", city: "Bengaluru" }))("POST", `/api/orders/${o.order_id}/reorder`)).status).toBe(404);
  });

  it("allergies mentioned only in chat bind the buttons too", async () => {
    const go = rest(await token({ diet: "veg", city: "Bengaluru" }));
    const milk = (await go("GET", "/api/restaurants/R043/menu")).body.dishes.find((d: any) => d.allergens.includes("dairy"));
    await go("PUT", "/api/cart", { items: [{ dish_id: milk.id, quantity: 1 }] });
    const conv = (await go("POST", "/api/conversations")).body;
    await go("PUT", `/api/conversations/${conv.id}`, { state: { genie: { constraints: { avoid_allergens: ["dairy"] } } }, messages: [] });
    expect((await go("PUT", "/api/cart", { items: [{ dish_id: milk.id, quantity: 1 }] })).body.error.code).toBe("ALLERGEN_CONFLICT");
    expect((await go("POST", "/api/cart/items", { dish_id: milk.id })).body.error.code).toBe("ALLERGEN_CONFLICT");
    const o = (await go("GET", `/api/cart/items/${milk.id}/swaps`)).body;
    const ids = [...o.milder, ...o.cheaper, ...o.faster].map((d: any) => d.dish_id);
    const menu = (await go("GET", "/api/restaurants/R043/menu")).body.dishes;
    expect(menu.filter((d: any) => ids.includes(d.id) && d.allergens.includes("dairy"))).toEqual([]);
  });
});

describe("rules that change after a dish is already in the cart", () => {
  const start = async (profile: object) => {
    const tok = await token(profile), m = await mcp(tok);
    clients.push(m.c);
    return { call: m.call, go: rest(tok) };
  };
  const RASMALAI = "D0769";
  const MEAT = "D0002";

  it("refuses the bill for an allergy mentioned after the dish was added, and allows it once the dish is gone", async () => {
    const { call } = await start({ diet: "veg", city: "Bengaluru" });
    await call("add_to_cart", { dish_id: RASMALAI });
    expect((await call("preview_order")).data.confirmation_id).toBeTruthy();
    const r = await call("preview_order", { avoid_allergens: ["milk"] });
    expect(r.error?.code).toBe("ALLERGEN_CONFLICT");
    expect(r.error?.message).toContain(RASMALAI);
    await call("update_cart_item", { dish_id: RASMALAI, quantity: 0 });
    await call("add_to_cart", { dish_id: "D0001" });
    const dosa = (await call("view_cart")).data.items[0];
    const free = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"].find((a) => !dosa.allergens.includes(a))!;
    expect((await call("preview_order", { avoid_allergens: [free] })).data.confirmation_id).toBeTruthy();
  });

  it("applies a diet stated in chat to search, menu, add and bill, and never loosens the profile", async () => {
    const { call } = await start({ diet: "nonveg", city: "Bengaluru" });
    await call("add_to_cart", { dish_id: MEAT });
    expect((await call("preview_order", { diet: "veg" })).error?.code).toBe("DIET_VIOLATION");
    expect((await call("add_to_cart", { dish_id: MEAT, diet: "veg" })).error?.code).toBe("DIET_VIOLATION");
    const found = (await call("search_restaurants", { diet: "jain" })).data.results.flatMap((r: any) => r.matching_dishes);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d: any) => d.jain_friendly)).toBe(true);
    const veg = await start({ diet: "veg", city: "Bengaluru" });
    expect((await veg.call("add_to_cart", { dish_id: MEAT, diet: "nonveg" })).error?.code).toBe("DIET_VIOLATION");
    const menu = (await veg.call("get_menu", { restaurant_id: "R001", diet: "nonveg" })).data.dishes;
    expect(menu.every((d: any) => d.veg_type === "veg")).toBe(true);
  });

  it("refuses to place an open bill if the profile changed in the meantime", async () => {
    const { call, go } = await start({ diet: "veg", city: "Bengaluru" });
    await call("add_to_cart", { dish_id: RASMALAI });
    const bill = (await call("preview_order")).data;
    await go("PATCH", "/api/me", { allergens: ["dairy"] });
    expect((await call("place_order", { confirmation_id: bill.confirmation_id })).error?.code).toBe("ALLERGEN_CONFLICT");
    await go("PATCH", "/api/me", { allergens: [] });
    expect((await call("place_order", { confirmation_id: bill.confirmation_id })).data.status).toBe("PLACED");
  });

  it("uses what was said in chat for the app's buttons and bill", async () => {
    const { go } = await start({ diet: "nonveg", city: "Bengaluru" });
    await go("PUT", "/api/cart", { items: [{ dish_id: MEAT, quantity: 1 }] });
    const conv = (await go("POST", "/api/conversations")).body;
    await go("PUT", `/api/conversations/${conv.id}`, { state: { genie: { constraints: { avoid_allergens: [], diet: "veg" } } }, messages: [] });
    expect((await go("POST", "/api/cart/items", { dish_id: MEAT })).body.error.code).toBe("DIET_VIOLATION");
    expect((await go("POST", "/api/orders/preview", {})).body.error.code).toBe("DIET_VIOLATION");
  });
});

describe("orders from several restaurants", () => {
  const VADA = "D2106", RASMALAI = "D0769"; // Sweet Corner 85 (R085) and Biryani Express 31 (R031)
  const start = async (profile: object = { diet: "veg", city: "Bengaluru" }) => {
    const m = await mcp(await token(profile));
    clients.push(m.c);
    return m.call;
  };

  it("keeps two orders side by side, each with its own bill, and one never blocks or joins the other", async () => {
    const call = await start();
    await call("add_to_cart", { dish_id: VADA });
    expect((await call("add_to_cart", { dish_id: RASMALAI })).error?.code).toBe("CART_RESTAURANT_MISMATCH"); // unchanged by default
    const cart = (await call("add_to_cart", { dish_id: RASMALAI, quantity: 2, separate_order: true })).data;
    expect([cart.restaurant.id, cart.other_orders.map((o: any) => o.restaurant.id)]).toEqual(["R085", ["R031"]]);
    const a = (await call("preview_order")).data, b = (await call("preview_order", { restaurant_id: "R031" })).data;
    expect([a.restaurant.id, b.restaurant.id]).toEqual(["R085", "R031"]);
    expect(b.total).toBe(cart.other_orders[0].total);
    // Changing one order spoils only its own bill.
    await call("update_cart_item", { dish_id: RASMALAI, quantity: 1 });
    expect((await call("place_order", { confirmation_id: b.confirmation_id })).error?.code).toBe("CART_CHANGED");
    const first = (await call("place_order", { confirmation_id: a.confirmation_id })).data;
    expect(first.items.map((i: any) => i.dish_id)).toEqual([VADA]);
    const rest = (await call("view_cart")).data;
    expect([rest.restaurant.id, rest.items[0].dish_id, rest.other_orders]).toEqual(["R031", RASMALAI, []]);
    const again = (await call("preview_order")).data;
    expect((await call("place_order", { confirmation_id: again.confirmation_id })).data.status).toBe("PLACED");
    expect((await call("view_cart")).data.item_count).toBe(0);
  });

  it("applies every safety rule to the second order too, including allergies said only in this call", async () => {
    const call = await start({ diet: "veg", city: "Bengaluru" });
    await call("add_to_cart", { dish_id: VADA });
    expect((await call("add_to_cart", { dish_id: RASMALAI, separate_order: true, avoid_allergens: ["dairy"] })).error?.code).toBe("ALLERGEN_CONFLICT");
    expect((await call("add_to_cart", { dish_id: RASMALAI, replace_cart: true, avoid_allergens: ["milk"] })).error?.code).toBe("ALLERGEN_CONFLICT");
    expect((await call("view_cart")).data.other_orders).toEqual([]);
  });

  it("replace_cart drops every order, and the main order's place is taken by the next one when it empties", async () => {
    const call = await start();
    await call("add_to_cart", { dish_id: VADA });
    await call("add_to_cart", { dish_id: RASMALAI, separate_order: true });
    const moved = (await call("update_cart_item", { dish_id: VADA, quantity: 0 })).data;
    expect([moved.restaurant.id, moved.other_orders]).toEqual(["R031", []]);
    await call("add_to_cart", { dish_id: VADA, separate_order: true });
    const only = (await call("add_to_cart", { dish_id: "D0001", replace_cart: true })).data;
    expect([only.items.length, only.other_orders]).toEqual([1, []]);
  });
});
