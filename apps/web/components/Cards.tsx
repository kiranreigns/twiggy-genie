"use client";
import { useEffect, useState } from "react";
import type { Cart, Order, Preview } from "@/lib/types";

const vegDot = (t: string) => (
  <span title={t} className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm border ${t === "veg" ? "border-green-600 bg-green-500" : t === "egg" ? "border-amber-600 bg-amber-400" : "border-red-700 bg-red-600"}`} />
);
const chilli = (n: number) => "🌶".repeat(Math.max(0, Math.min(5, n)));

export function CartPanel({ cart }: { cart: Cart | null }) {
  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h2 className="mb-2 font-semibold">🛒 Your cart</h2>
      {!cart?.items.length ? (
        <p className="text-sm text-stone-500">Empty. Ask Genie for something tasty.</p>
      ) : (
        <div className="space-y-2 text-sm">
          <p className="font-medium">{cart.restaurant?.name}{cart.restaurant && !cart.restaurant.is_open && <span className="ml-2 text-red-600">closed</span>}</p>
          <ul className="space-y-1">
            {cart.items.map((i) => (
              <li key={i.dish_id} className="flex items-center gap-2">
                {vegDot(i.veg_type)}
                <span className="flex-1">{i.quantity} × {i.name} <span className="text-xs">{chilli(i.spice_level)}</span></span>
                <span>₹{i.line_total}</span>
              </li>
            ))}
          </ul>
          <div className="border-t pt-2">
            {cart.delivery_fee > 0 && <p className="flex justify-between text-stone-500"><span>Delivery</span><span>₹{cart.delivery_fee}</span></p>}
            <p className="flex justify-between font-semibold"><span>Total</span><span>₹{cart.total}</span></p>
            {cart.eta_min && <p className="text-stone-500">Arrives in ~{cart.eta_min} min</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function PreviewCard({ p }: { p: Preview }) {
  return (
    <div className="my-2 rounded-xl border border-brand/40 bg-orange-50/60 p-3 text-sm">
      <p className="font-semibold">Order preview · {p.restaurant.name}</p>
      <ul className="my-1">
        {p.items.map((i) => <li key={i.dish_id} className="flex gap-2">{vegDot(i.veg_type)}<span className="flex-1">{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></li>)}
      </ul>
      <p className="font-semibold">Total ₹{p.total} · ETA ~{p.eta_min} min</p>
      <p className="text-stone-600">Deliver to {p.deliver_to.line}, {p.deliver_to.city}</p>
      {p.requires_high_value_ack && <p className="mt-1 font-medium text-amber-700">Above ₹2,000: you'll be asked to confirm twice.</p>}
      {p.over_budget && <p className="text-amber-700">Over your default budget.</p>}
    </div>
  );
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

/** Order card that subscribes to live status updates over SSE (G3). */
export function LiveOrderCard({ initial }: { initial: Order }) {
  const [o, setO] = useState(initial);
  useEffect(() => {
    if (["DELIVERED", "CANCELLED"].includes(initial.status)) return;
    const es = new EventSource(`/api/orders/${initial.order_id}/events`);
    es.addEventListener("order", (e) => {
      const v = JSON.parse((e as MessageEvent).data) as Order;
      if (v.order_id === initial.order_id) setO(v);
      if (["DELIVERED", "CANCELLED"].includes(v.status)) es.close();
    });
    return () => es.close();
  }, [initial.order_id, initial.status]);

  const idx = STEPS.indexOf(o.status);
  return (
    <div className="my-2 rounded-xl border border-green-300 bg-green-50/60 p-3 text-sm">
      <p className="font-semibold">Order {o.order_id} · {o.restaurant.name} · ₹{o.total}</p>
      {o.status === "CANCELLED" ? (
        <p className="text-red-600">Cancelled</p>
      ) : (
        <>
          <div className="my-2 flex gap-1">
            {STEPS.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded ${i <= idx ? "bg-green-500" : "bg-stone-200"}`} />)}
          </div>
          <p>{o.status.replaceAll("_", " ").toLowerCase()} {o.status !== "DELIVERED" && `· ~${o.eta_remaining_min} min to go`}</p>
        </>
      )}
    </div>
  );
}
