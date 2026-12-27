"use client";
import { ArrowClockwise, HouseLine, MapPin, Minus, Moped, Plus, Storefront, Timer, Trash, WarningCircle } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { CartStore } from "@/lib/cart";
import { FINE, gsap, reducedMotion, secs, useGSAP } from "@/lib/gsap";
import { j, platesOf, type Cart, type Order, type Preview } from "@/lib/types";
import { DishIcon } from "./DishArt";
import { VegMark } from "./VegMark";

const sig = (items: { dish_id: string; quantity: number }[]) => items.map((i) => `${i.dish_id}:${i.quantity}`).sort().join();
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The bill. Its buttons say the same words a person would type, so the server-side confirmation rules still apply. */
export function PreviewCard({ p, active, several, cart, onSay, onChange }: { p: Preview; active: boolean; /** Another bill is open too, so the button has to say which one it means. */ several: boolean; cart: Cart | null; onSay: (t: string) => void; onChange: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [expired, setExpired] = useState(() => Date.parse(p.expires_at) <= Date.now());
  useEffect(() => {
    const ms = Date.parse(p.expires_at) - Date.now();
    setExpired(ms <= 0);
    if (ms <= 0) return;
    const t = setTimeout(() => setExpired(true), ms);
    return () => clearTimeout(t);
  }, [p.expires_at]);
  useGSAP(() => {
    if (active) gsap.from(el.current, { clipPath: "inset(0 0 100% 0)", y: -10, duration: secs(0.55), ease: "power2.out", clearProps: "clipPath,transform" });
  }, []);
  const stale = active && (expired || (cart !== null && sig(platesOf(cart).find((x) => x.restaurant!.id === p.restaurant.id)?.items ?? []) !== sig(p.items)));
  return (
    <div ref={el} className="bill my-3 max-w-md bg-haldi-soft px-5 pt-5">
      <p className="display text-xl">{p.restaurant.name}</p>
      <ul className="my-3 space-y-1.5">
        {p.items.map((i) => <li key={i.dish_id} className="flex gap-2"><VegMark type={i.veg_type} /><span className="flex-1">{i.quantity} × {i.name}</span><span className="num">{inr(i.line_total)}</span></li>)}
        {p.delivery_fee > 0 && <li className="flex justify-between pl-5.5"><span>Delivery</span><span className="num">{inr(p.delivery_fee)}</span></li>}
      </ul>
      <div className="flex items-end justify-between border-t-2 border-dashed border-ink/25 pt-3"><span className="font-semibold">Total</span><span className="display num text-3xl">{inr(p.total)}</span></div>
      <p className="mt-3 flex items-start gap-2"><Timer weight="bold" className="mt-1 shrink-0" />About {p.eta_min} min</p>
      <p className="flex items-start gap-2"><MapPin weight="bold" className="mt-1 shrink-0" />{p.deliver_to.line}, {p.deliver_to.city}</p>
      {(p.requires_high_value_ack || p.over_budget) && (
        <p className="mt-2 flex items-start gap-2 font-semibold text-rani-dark"><WarningCircle weight="fill" className="mt-1 shrink-0" />{p.requires_high_value_ack ? "Over ₹2,000, so Genie will ask you to confirm twice." : "This is over your usual budget."}</p>
      )}
      {active && (stale ? (
        <div className="mt-4"><p className="mb-2">{expired ? "This bill has expired." : "Your plate changed after this bill."}</p><button className="btn btn-rani" onClick={() => onSay("Show me the order preview")}>Get a new bill</button></div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2"><button className="btn btn-rani" onClick={() => onSay(several ? `Place the ${p.restaurant.name} order` : "yes")}>Place {several ? "this order" : "order"}</button><button className="btn btn-line" onClick={onChange}>Change something</button></div>
      ))}
    </div>
  );
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const HEAD: Record<string, string> = { PLACED: "Order placed", ACCEPTED: "The kitchen has your order", PREPARING: "Cooking now", OUT_FOR_DELIVERY: "On its way", DELIVERED: "Delivered. Enjoy!", CANCELLED: "Order cancelled" };
const ROUTE = "M34 74C90 74 86 28 150 28S214 78 276 78 330 40 386 40";
const done = (s: string) => s === "DELIVERED" || s === "CANCELLED";
const along = (o: Order) => (o.status === "OUT_FOR_DELIVERY" ? 0.4 + 0.5 * (1 - Math.min(1, o.eta_remaining_min / Math.max(1, o.eta_min))) : [0, 0.05, 0.12, 0.4, 1][STEPS.indexOf(o.status)] ?? 0);

/** Order card that follows live status over SSE. The scooter's position on the route is the progress bar. */
export function LiveOrderCard({ initial, locked, onReorder }: { initial: Order; locked: boolean; onReorder: (o: Order) => void }) {
  const [o, setO] = useState(initial);
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const at = useRef<number | null>(null);

  useEffect(() => {
    let es: EventSource | null = null, gone = false;
    // Saved messages hold the status at order time. Fetch the current one first, so finished orders don't each hold a stream open.
    j<Order>(`/api/orders/${initial.order_id}`).catch(() => initial).then((now) => {
      if (gone) return;
      setO(now);
      if (done(now.status)) return;
      es = new EventSource(`/api/orders/${initial.order_id}/events`);
      es.addEventListener("order", (e) => {
        const v = JSON.parse((e as MessageEvent).data) as Order;
        if (v.order_id === initial.order_id) setO(v);
        if (done(v.status)) es?.close();
      });
    });
    return () => { gone = true; es?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.order_id]);

  const to = along(o);
  useGSAP(() => {
    if (o.status === "CANCELLED") return;
    const from = at.current ?? 0;
    at.current = to;
    const dur = secs(1.6);
    gsap.fromTo(".trail", { strokeDashoffset: 1 - from }, { ...FINE, strokeDashoffset: 1 - to, duration: dur, ease: "power2.inOut", overwrite: true });
    // MotionPath looks selectors up in the whole page, so with two orders it would use the first card's road. Pass this card's own.
    const road = root.current!.querySelector<SVGPathElement>(".route")!;
    const ride = { path: road, align: road, alignOrigin: [0.5, 0.85] as [number, number], start: from };
    gsap.fromTo(".scooter", { motionPath: { ...ride, end: from } }, { motionPath: { ...ride, end: to }, duration: dur, ease: "power2.inOut", overwrite: true });
  }, { dependencies: [o.status, to], scope: root });
  useGSAP(() => {
    if (o.status === "OUT_FOR_DELIVERY" && !reducedMotion()) gsap.to(".bump", { y: -2.5, duration: 0.18, repeat: -1, yoyo: true, ease: "sine.inOut" });
  }, { dependencies: [o.status], scope: root, revertOnUpdate: true });

  async function cancel() {
    if (!ask) return setAsk(true);
    try {
      setO(await j<Order>(`/api/orders/${o.order_id}/cancel`, { method: "POST", body: "{}" }));
    } catch (e) {
      setErr((e as Error).message);
    }
    setAsk(false);
  }

  const off = o.status === "CANCELLED";
  return (
    <div ref={root} className={`my-3 max-w-md rounded-2xl p-5 ${off ? "bg-steel-soft" : "bg-dhania-soft"}`}>
      <div className="flex items-start justify-between gap-3" aria-live="polite">
        <div><p className="display text-xl">{HEAD[o.status] ?? o.status}</p><p>{o.restaurant.name}, {inr(o.total)}</p></div>
        {!done(o.status) && <p className="text-right leading-none"><span className="display num text-3xl">{o.eta_remaining_min}</span><span className="block text-sm">min left</span></p>}
      </div>
      {!off && (
        <svg viewBox="0 0 420 104" className="my-2 w-full" role="img" aria-label={`Step ${STEPS.indexOf(o.status) + 1} of ${STEPS.length}: ${HEAD[o.status]}`}>
          <path d={ROUTE} fill="none" stroke="#fff" strokeWidth={12} strokeLinecap="round" />
          <path className="route trail" d={ROUTE} pathLength={1} fill="none" stroke="#1f7a4d" strokeWidth={12} strokeLinecap="round" strokeDasharray={1} strokeDashoffset={1} />
          <Storefront x={8} y={76} size={26} weight="fill" color="#2b1033" /><HouseLine x={388} y={50} size={28} weight="fill" color="#2b1033" />
          <g className="scooter"><g className="bump"><circle r={19} cx={18} cy={18} fill="#d81b60" /><Moped x={5} y={5} size={26} weight="fill" color="#fff" /></g></g>
        </svg>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>Order {o.order_id}</span>
        {o.can_cancel && !off && <button onClick={cancel} onBlur={() => setAsk(false)} className={`btn px-3 py-1.5 ${ask ? "btn-rani" : "btn-line"}`}>{ask ? "Yes, cancel it" : "Cancel order"}</button>}
        {done(o.status) && <button disabled={locked} onClick={() => onReorder(o)} className="btn btn-line px-3 py-1.5"><ArrowClockwise weight="bold" />Order again</button>}
      </div>
      {err && <p role="alert" className="mt-2 font-medium text-rani-dark">{err}</p>}
    </div>
  );
}

export type Pick = { id: string; name: string; veg: string; price: number; eta_min: number; restaurant: string };

/** Dishes Genie found, as things you can pick up instead of a list to read. Taps go straight to the plate, so you can take as many as you like. */
export function DishShelf({ picks, store, busy, fresh, onReview }: { picks: Pick[]; store: CartStore; busy: boolean; /** Just arrived, so it makes an entrance. */ fresh: boolean; /** Set on the newest shelf only. */ onReview?: () => void }) {
  const row = useRef<HTMLUListElement>(null);
  useGSAP(() => {
    if (fresh) gsap.from(row.current!.querySelectorAll(".dish"), { y: -24, scale: 0.8, autoAlpha: 0, duration: secs(0.45), stagger: secs(0.05), ease: "power3.out" });
  }, []);
  const step = "grid size-9 place-items-center rounded-full hover:bg-ink hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink";
  const plates = platesOf(store.cart);
  return (
    <>
      <ul ref={row} className="shelf my-3 flex snap-x gap-3 overflow-x-auto pb-3" aria-label="Dishes Genie found" tabIndex={0}>
        {picks.map((p) => {
          const n = store.count(p.id);
          return (
            <li key={p.id} className="flex w-44 shrink-0 snap-start flex-col rounded-2xl bg-steel-soft p-3">
              <DishIcon name={p.name} className="dish mx-auto size-24" />
              <p className="mt-2 flex items-start gap-1.5 leading-tight font-semibold"><VegMark type={p.veg} />{p.name}</p>
              <p className="mt-1 mb-3 text-sm leading-snug text-ink-soft">{p.restaurant}, {p.eta_min} min</p>
              <div className="mt-auto flex h-10 items-center justify-between gap-1"><span className="num text-lg font-bold">{inr(p.price)}</span>
                {n === 0 ? <button disabled={busy} onClick={() => store.add(p.id)} aria-label={`Add ${p.name} from ${p.restaurant}, ${inr(p.price)}`} className="btn btn-rani px-3.5 py-1 text-sm">Add</button> : (
                  <div className="flex items-center rounded-full bg-white p-0.5" role="group" aria-label={`Quantity of ${p.name}, ${inr(p.price)}`}>
                    <button className={step} disabled={busy || store.saving} onClick={() => store.setQty({ dish_id: p.id, name: p.name }, n - 1)} aria-label={n === 1 ? `Remove ${p.name}` : `One less ${p.name}`}>{n === 1 ? <Trash weight="bold" /> : <Minus weight="bold" />}</button>
                    <span className="num w-5 text-center font-bold" aria-live="polite">{n}</span>
                    <button className={step} disabled={busy || n >= 20} onClick={() => store.add(p.id)} aria-label={`One more ${p.name}`}><Plus weight="bold" /></button>
                  </div>
                )}</div>
            </li>
          );
        })}
      </ul>
      {onReview && picks.some((p) => store.count(p.id) > 0) && plates.length > 0 && (
        <button className="btn bg-ink text-white hover:bg-ink/85" disabled={busy || store.saving} onClick={onReview}>Review {plates.length > 1 ? `${plates.length} orders` : "order"}, {inr(plates.reduce((s, p) => s + p.total, 0))}</button>
      )}
    </>
  );
}
