"use client";
import { ArrowsLeftRight, Minus, Plus, Timer, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import type { CartStore } from "@/lib/cart";
import type { Order } from "@/lib/types";
import { NoticeBar } from "./NoticeBar";
import { PastOrders } from "./PastOrders";
import { Rupees } from "./Rupees";
import { Spice } from "./Spice";
import { SwapPicker } from "./SwapPicker";
import { Thali } from "./Thali";
import { VegMark } from "./VegMark";

export type Budget = { amount: number; /** Said in this chat ("under 300"), rather than saved in the profile. */ fromChat: boolean };

/** The table: a live thali, the dishes on it with quantity and swap controls, and the way to checkout. */
export function CartPanel({ store, budget, onReview, onReorder, busy }: { store: CartStore; budget: Budget; onReview: () => void; onReorder: (o: Order) => void; busy: boolean }) {
  const { cart, notice } = store;
  const [swapId, setSwapId] = useState<string | null>(null);
  const items = cart?.items ?? [];
  const locked = busy || store.saving;
  const swapping = items.find((i) => i.dish_id === swapId);
  const left = budget.amount - (cart?.total ?? 0);
  const step = "grid size-9 place-items-center rounded-full hover:bg-ink hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink";

  return (
    <div className="flex min-h-full flex-col gap-5">
      <Thali bowls={items.map((i) => ({ id: i.dish_id, name: i.name, quantity: i.quantity }))} budget={{ spent: cart?.total ?? 0, limit: budget.amount }}
        selected={swapping?.dish_id} onPick={(id) => setSwapId(id === swapId ? null : id)} className="mx-auto w-full max-w-[260px] shrink-0 lg:max-w-[340px]" />
      {items.length > 0 && (
        <p className={`-mt-2 text-center font-semibold ${left < 0 ? "text-rani-dark" : ""}`}>
          ₹{Math.abs(left).toLocaleString("en-IN")} {left < 0 ? "over" : "left of"} {budget.fromChat ? "the" : "your"} ₹{budget.amount.toLocaleString("en-IN")} {budget.fromChat ? "you told Genie" : "budget"}
        </p>
      )}
      {notice && <NoticeBar key={notice.id} notice={notice} store={store} locked={locked} />}
      {store.error && <p role="alert" className="font-medium text-rani-dark">{store.error}</p>}
      {!items.length ? (
        <>
          <div>
            <h2 className="display text-2xl">Your plate is empty</h2>
            <p className="mt-1">Tell Genie what you want and it lands here.</p>
          </div>
          {cart && <PastOrders brief locked={locked} onReorder={onReorder} />}
        </>
      ) : swapping ? (
        <SwapPicker item={swapping} locked={locked} onBack={() => setSwapId(null)} onSwap={async (to) => { if (await store.swap(swapping, to)) setSwapId(null); }} />
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <h2 className="display text-2xl">{cart!.restaurant?.name}</h2>
            <button onClick={store.clear} disabled={locked} className="btn shrink-0 px-2 py-1 text-sm hover:text-rani-dark"><Trash weight="bold" />Clear</button>
          </div>
          {cart!.restaurant && !cart!.restaurant.is_open && <p className="font-semibold text-rani-dark">This restaurant is closed now. Ask Genie for another.</p>}
          <ul className="divide-y-2 divide-ink/10">
            {items.map((i) => (
              <li key={i.dish_id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-start gap-2 leading-snug font-semibold"><VegMark type={i.veg_type} />{i.name}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="num">₹{i.line_total.toLocaleString("en-IN")}</span>{i.spice_level > 0 && <Spice n={i.spice_level} />}
                    <button disabled={locked} onClick={() => setSwapId(i.dish_id)} aria-label={`Swap ${i.name}`} className="inline-flex items-center gap-1 rounded-sm px-1 py-1 font-semibold underline decoration-2 underline-offset-4 hover:text-rani-dark disabled:opacity-40"><ArrowsLeftRight weight="bold" />Swap</button>
                  </p>
                </div>
                <div className="flex items-center rounded-full bg-white p-0.5" role="group" aria-label={`Quantity of ${i.name}`}>
                  <button className={step} disabled={locked} onClick={() => store.setQty(i, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}>{i.quantity === 1 ? <Trash weight="bold" /> : <Minus weight="bold" />}</button>
                  <span className="num w-6 text-center font-bold" aria-live="polite">{i.quantity}</span>
                  <button className={step} disabled={locked || i.quantity >= 20} onClick={() => store.setQty(i, i.quantity + 1)} aria-label={`One more ${i.name}`}><Plus weight="bold" /></button>
                </div>
              </li>
            ))}
          </ul>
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
