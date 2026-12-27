"use client";
import { useCallback, useRef, useState } from "react";
import { j, platesOf, type Cart, type CartLine, type Order, type Reorder } from "./types";

type Lines = { dish_id: string; quantity: number }[];
export type Notice = { id: number; text: string; undo?: Lines; /** Stays until the next action, because it says something the user should read. */ stay?: boolean };
const lines = (items: CartLine[]): Lines => items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity }));
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The cart as the app sees it: every direct change goes through here, so each removal, swap or reorder can be undone. */
export function useCart() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Taps on + that the server hasn't answered yet, so the count moves at once. */
  const [adding, setAdding] = useState<Record<string, number>>({});
  const version = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const show = useCallback((c: Cart) => { version.current++; setCart(c); }, []);

  /** Rereads the cart, unless something newer arrived while the request was in flight. */
  const refresh = useCallback(async () => {
    const v = version.current;
    try {
      const c = await j<Cart>("/api/cart");
      if (v === version.current) show(c);
    } catch { /* the next change or turn refreshes it */ }
  }, [show]);

  /** Changes run one after another, so quick taps all count and an older answer never replaces a newer one. */
  function run<T>(call: () => Promise<T>, then: (r: T) => Omit<Notice, "id"> | null): Promise<boolean> {
    const next = queue.current.then(() => save(call, then));
    queue.current = next;
    return next;
  }
  async function save<T>(call: () => Promise<T>, then: (r: T) => Omit<Notice, "id"> | null): Promise<boolean> {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const n = then(await call());
      if (n) setNotice({ ...n, id: Date.now() });
      return true;
    } catch (e) {
      setError((e as Error).message);
      void refresh();
      return false;
    } finally {
      setSaving(false);
    }
  }
  const before = () => lines(platesOf(cart).flatMap((p) => p.items));
  const send = (path: string, method: string, body: unknown = {}) => () => j<Cart>(path, { method, body: JSON.stringify(body) });

  return {
    cart, saving, error, notice, show, refresh,
    dismiss: useCallback(() => setNotice(null), []),
    /** How many of a dish are on the plate, counting taps still being saved. */
    count: (dishId: string) => (platesOf(cart).flatMap((p) => p.items).find((i) => i.dish_id === dishId)?.quantity ?? 0) + (adding[dishId] ?? 0),
    add: async (dishId: string) => {
      const bump = (n: number) => setAdding((a) => ({ ...a, [dishId]: (a[dishId] ?? 0) + n }));
      bump(1);
      // A dish from another restaurant sits beside the first as its own order.
      const ok = await run(send("/api/cart/items", "POST", { dish_id: dishId, separate_order: true }), (c) => { show(c); bump(-1); return null; });
      if (!ok) bump(-1);
      return ok;
    },
    setQty: (i: Pick<CartLine, "dish_id" | "name">, quantity: number) => {
      const undo = before();
      return run(send(`/api/cart/items/${i.dish_id}`, "PATCH", { quantity }), (c) => { show(c); return quantity === 0 ? { text: `${i.name} removed`, undo } : null; });
    },
    clear: (restaurant: { id: string; name: string }) => { const undo = before(); return run(send(`/api/cart?restaurant_id=${restaurant.id}`, "DELETE"), (c) => { show(c); return { text: `${restaurant.name} cleared`, undo }; }); },
    swap: (i: CartLine, to: { dish_id: string; name: string }) => {
      const undo = before();
      return run(send(`/api/cart/items/${i.dish_id}/swap`, "POST", { to: to.dish_id }), (c) => { show(c); return { text: `${i.name} swapped for ${to.name}`, undo }; });
    },
    undo: (n: Notice) => run(send("/api/cart", "PUT", { items: n.undo }), (c) => { show(c); return null; }),
    reorder: (o: Pick<Order, "order_id" | "restaurant">) => {
      const undo = before();
      return run(() => j<Reorder>(`/api/orders/${o.order_id}/reorder`, { method: "POST", body: "{}" }), (r) => {
        show(r.cart);
        const left = r.skipped.map((s) => `${s.name} was left out: ${s.reason}.`);
        const prices = r.price_changes.map((p) => `${p.name} is now ${inr(p.now)}, was ${inr(p.was)}.`);
        return { text: [`Your ${o.restaurant.name} order is back on the plate.`, ...left, ...prices].join(" "), undo, stay: left.length + prices.length > 0 };
      });
    },
  };
}
export type CartStore = ReturnType<typeof useCart>;
