"use client";
import { Minus, Pepper, Plus, Timer, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import { j, type Cart } from "@/lib/types";
import { VegMark } from "./VegMark";
import { Rupees } from "./Rupees";
import { Thali } from "./Thali";

/** The table: a live thali, the dishes on it with quantity controls, and the way to checkout. */
export function CartPanel({ cart, onCart, onReview, busy }: { cart: Cart | null; onCart: (c: Cart) => void; onReview: () => void; busy: boolean }) {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const items = cart?.items ?? [];
  const locked = busy || saving;

  async function change(path: string, init: RequestInit) {
    setErr(null);
    setSaving(true);
    try {
      onCart(await j<Cart>(path, init));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const setQty = (id: string, quantity: number) => change(`/api/cart/items/${id}`, { method: "PATCH", body: JSON.stringify({ quantity }) });
  const step = "grid size-9 place-items-center rounded-full hover:bg-ink hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink";

  return (
    <div className="flex min-h-full flex-col gap-5">
      <Thali bowls={items.map((i) => ({ id: i.dish_id, name: i.name, quantity: i.quantity }))} className="mx-auto w-full max-w-[260px] lg:max-w-[340px]" />
      {!items.length ? (
        <div>
          <h2 className="display text-2xl">Your plate is empty</h2>
          <p className="mt-1">Tell Genie what you want and it lands here.</p>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <h2 className="display text-2xl">{cart!.restaurant?.name}</h2>
            <button onClick={() => change("/api/cart", { method: "DELETE", body: "{}" })} disabled={locked} className="btn shrink-0 px-2 py-1 text-sm hover:text-rani-dark"><Trash weight="bold" />Clear</button>
          </div>
          {cart!.restaurant && !cart!.restaurant.is_open && <p className="font-semibold text-rani-dark">This restaurant is closed now. Ask Genie for another.</p>}
          <ul className="divide-y-2 divide-ink/10">
            {items.map((i) => (
              <li key={i.dish_id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-start gap-2 leading-snug font-semibold"><VegMark type={i.veg_type} />{i.name}</p>
                  <p className="mt-0.5 flex items-center gap-2 text-sm"><span className="num">₹{i.line_total.toLocaleString("en-IN")}</span>{i.spice_level > 0 && <Spice n={i.spice_level} />}</p>
                </div>
                <div className="flex items-center rounded-full bg-white p-0.5" role="group" aria-label={`Quantity of ${i.name}`}>
                  <button className={step} disabled={locked} onClick={() => setQty(i.dish_id, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}>{i.quantity === 1 ? <Trash weight="bold" /> : <Minus weight="bold" />}</button>
                  <span className="num w-6 text-center font-bold" aria-live="polite">{i.quantity}</span>
                  <button className={step} disabled={locked || i.quantity >= 20} onClick={() => setQty(i.dish_id, i.quantity + 1)} aria-label={`One more ${i.name}`}><Plus weight="bold" /></button>
                </div>
              </li>
            ))}
          </ul>
          {err && <p role="alert" className="font-medium text-rani-dark">{err}</p>}
          <div className="mt-auto space-y-3 pt-2">
            {cart!.delivery_fee > 0 && <p className="flex justify-between"><span>Delivery</span><span className="num">₹{cart!.delivery_fee}</span></p>}
            <div className="flex items-end justify-between">
              <Rupees value={cart!.total} className="display text-4xl" />
              {cart!.eta_min && <p className="flex items-center gap-1.5 font-semibold"><Timer weight="bold" />{cart!.eta_min} min</p>}
            </div>
            <button onClick={onReview} disabled={locked} className="btn w-full bg-ink py-3 text-lg text-white hover:bg-ink/85">Review order</button>
          </div>
        </>
      )}
    </div>
  );
}

export function Spice({ n }: { n: number }) {
  return <span className="inline-flex text-rani" role="img" aria-label={`Spice ${n} of 5`}>{Array.from({ length: Math.min(5, n) }, (_, i) => <Pepper key={i} weight="fill" size={14} />)}</span>;
}
