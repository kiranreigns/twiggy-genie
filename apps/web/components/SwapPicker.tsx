"use client";
import { ArrowLeft } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";
import { j, type CartLine, type SwapOption, type SwapOptions } from "@/lib/types";
import { DishIcon } from "./DishArt";
import { Spice } from "./Spice";
import { VegMark } from "./VegMark";

const GOALS = [["milder", "Milder"], ["cheaper", "Cheaper"], ["faster", "Faster"]] as const;
type Goal = (typeof GOALS)[number][0];

function gain(goal: Goal, from: CartLine, to: SwapOption, prep: number) {
  if (goal === "cheaper") return `₹${(from.unit_price - to.price).toLocaleString("en-IN")} less`;
  if (goal === "faster") return `${prep} min to cook`;
  return to.spice_level === 0 ? "No spice" : null;
}

/** Alternatives to one dish, from the same kitchen and already checked against the user's diet and allergies. */
export function SwapPicker({ item, locked, onSwap, onBack }: { item: CartLine; locked: boolean; onSwap: (to: SwapOption) => void; onBack: () => void }) {
  const [options, setOptions] = useState<SwapOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const [goal, setGoal] = useState<Goal>("milder");
  const root = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let gone = false;
    setOptions(null);
    setFailed(false);
    head.current?.focus();
    j<SwapOptions>(`/api/cart/items/${item.dish_id}/swaps`)
      .then((o) => {
        if (gone) return;
        setOptions(o);
        setGoal(GOALS.find(([g]) => o[g].length)?.[0] ?? "milder");
      })
      .catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [item.dish_id]);
  useGSAP(() => {
    if (options) gsap.from(".option", { x: 28, autoAlpha: 0, duration: secs(0.35), stagger: secs(0.05), ease: "power3.out" });
  }, { dependencies: [options, goal], scope: root });

  const list = options?.[goal] ?? [];
  return (
    <div ref={root}>
      <button onClick={onBack} className="btn -ml-3 px-3 py-1.5"><ArrowLeft weight="bold" />Back to plate</button>
      <h2 ref={head} tabIndex={-1} className="display mt-1 text-2xl outline-none">Swap {item.name}</h2>
      <div className="mt-3 flex gap-1 rounded-full bg-white/50 p-1" role="group" aria-label="What should the swap be?">
        {GOALS.map(([g, label]) => (
          <button key={g} aria-pressed={goal === g} disabled={!options || !options[g].length} onClick={() => setGoal(g)}
            className={`flex-1 rounded-full py-2 font-semibold transition-colors disabled:opacity-40 ${goal === g ? "bg-ink text-white" : "hover:bg-white"}`}>{label}</button>
        ))}
      </div>
      <ul className="mt-3 space-y-2" aria-busy={!options && !failed}>
        {list.map((o) => (
          <li key={`${goal}-${o.dish_id}`} className="option">
            <button disabled={locked} onClick={() => onSwap(o)} aria-label={`Swap ${item.name} for ${o.name}, ₹${o.price}`} className="flex w-full items-center gap-3 rounded-2xl bg-white p-2 pr-4 text-left hover:bg-haldi-soft disabled:opacity-50">
              <DishIcon name={o.name} className="size-14 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="flex items-start gap-2 leading-snug font-semibold"><VegMark type={o.veg_type} />{o.name}</span>
                <span className="mt-0.5 flex items-center gap-2 text-sm">{gain(goal, item, o, o.prep_minutes)}{o.spice_level > 0 && <Spice n={o.spice_level} />}</span>
              </span>
              <span className="num font-bold">₹{o.price.toLocaleString("en-IN")}</span>
            </button>
          </li>
        ))}
      </ul>
      {!options && !failed && <p role="status" className="mt-3">Looking in the same kitchen…</p>}
      {failed && <p role="alert" className="mt-3 font-medium text-rani-dark">Couldn't load swaps. Go back and try again.</p>}
      {options && !GOALS.some(([g]) => options[g].length) && <p className="mt-3">This is already the mildest, cheapest and quickest dish here that suits you.</p>}
    </div>
  );
}
