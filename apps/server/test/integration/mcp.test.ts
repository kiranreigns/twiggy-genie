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
