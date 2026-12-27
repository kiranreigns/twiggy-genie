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
  const version = useRef(0);
  const show = useCallback((c: Cart) => { version.current++; setCart(c); }, []);

  /** Rereads the cart, unless something newer arrived while the request was in flight. */
  const refresh = useCallback(async () => {
    const v = version.current;
    try {
      const c = await j<Cart>("/api/cart");
      if (v === version.current) show(c);
    } catch { /* the next change or turn refreshes it */ }
  }, [show]);

  async function run<T>(call: () => Promise<T>, then: (r: T) => Omit<Notice, "id"> | null): Promise<boolean> {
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
    setQty: (i: CartLine, quantity: number) => {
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
