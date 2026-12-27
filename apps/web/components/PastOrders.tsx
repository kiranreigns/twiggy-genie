"use client";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";
import { j, type Order } from "@/lib/types";
import { DishIcon } from "./DishArt";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const same = (o: Order) => o.items.map((i) => `${i.dish_id}:${i.quantity}`).sort().join();

/** Earlier orders, each one tap from the plate. `brief` shows the last three different ones and stays quiet when there are none. */
export function PastOrders({ brief, locked, onReorder }: { brief?: boolean; locked: boolean; onReorder: (o: Order) => void }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    j<{ orders: Order[] }>("/api/orders").then((r) => { if (!gone) setOrders(r.orders); }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, []);
  const seen = new Set<string>();
  const list = !brief ? orders ?? [] : (orders ?? []).filter((o) => o.status !== "CANCELLED" && !seen.has(same(o)) && !!seen.add(same(o))).slice(0, 3);
  useGSAP(() => { if (list.length) gsap.from(".past", { y: 18, autoAlpha: 0, duration: secs(0.4), stagger: secs(0.06), ease: "power3.out" }); }, { dependencies: [orders], scope: root });

  if (brief && !list.length) return null;
  return (
    <div ref={root}>
      <h2 className={`display ${brief ? "text-lg" : "pr-14 text-2xl"}`}>{brief ? "Order again" : "Your orders"}</h2>
      {!brief && <p className="mt-1">Ordering again fills your plate. You still check the bill first.</p>}
      {!brief && !orders && !failed && <p role="status" className="mt-4">Fetching your orders…</p>}
      {failed && <p role="alert" className="mt-4 font-medium text-rani-dark">Couldn't load your orders. Close this and try again.</p>}
      {!brief && orders?.length === 0 && <p className="mt-4">Nothing yet. Tell Genie what you want and your first order shows up here.</p>}
      <ul className="mt-3 space-y-2">
        {list.map((o) => (
          <li key={o.order_id} className="past flex items-center gap-3 rounded-2xl bg-white p-3">
            <DishIcon name={o.items[0]?.name ?? ""} className="size-14 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="leading-snug font-semibold">{o.items.map((i) => (i.quantity > 1 ? `${i.quantity} × ${i.name}` : i.name)).join(", ")}</p>
              <p className="text-sm text-ink-soft">{o.restaurant.name}, {when(o.placed_at)}{o.status === "CANCELLED" && ", cancelled"}</p>
              <p className="num text-sm font-bold">₹{o.total.toLocaleString("en-IN")}</p>
            </div>
            <button disabled={locked} onClick={() => onReorder(o)} aria-label={`Order again from ${o.restaurant.name}: ${o.items.map((i) => i.name).join(", ")}`} className="btn btn-rani shrink-0 px-3.5 py-2"><ArrowClockwise weight="bold" />Again</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
