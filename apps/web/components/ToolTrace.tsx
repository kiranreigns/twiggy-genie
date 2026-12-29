"use client";
import { BowlFood, CaretDown, ClockCounterClockwise, type Icon, MagnifyingGlass, Moped, Receipt, ShieldCheck, WarningCircle, XCircle } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { gsap, reducedMotion, secs, useGSAP } from "@/lib/gsap";

const TOOLS: Record<string, [doing: string, done: string, Icon]> = {
  search_restaurants: ["Looking around", "Searched nearby kitchens", MagnifyingGlass],
  get_menu: ["Reading the menu", "Read the menu", MagnifyingGlass],
  add_to_cart: ["Adding to your plate", "Added to your plate", BowlFood],
  update_cart_item: ["Updating your plate", "Updated your plate", BowlFood],
  view_cart: ["Checking your plate", "Checked your plate", BowlFood],
  preview_order: ["Writing the bill", "Wrote the bill", Receipt],
  place_order: ["Placing the order", "Placed the order", Moped],
  track_order: ["Finding your order", "Found your order", Moped],
  cancel_order: ["Cancelling the order", "Cancelled the order", XCircle],
  get_order_history: ["Checking past orders", "Checked past orders", ClockCounterClockwise],
};
const STOPPED: Record<string, string> = {
  CART_RESTAURANT_MISMATCH: "Left out: different restaurant",
  CONFIRMATION_REQUIRED: "Stopped until you say yes", OVER_USER_LIMIT: "Stopped: over your limit", DIET_VIOLATION: "Stopped: not in your diet",
  ALLERGEN_CONFLICT: "Stopped: contains your allergen", RESTAURANT_CLOSED: "Stopped: restaurant is closed", ALREADY_IN_CART: "Already on your plate, fixing the quantity",
};
export type Step = { id: string; name: string; state: string; input: unknown; output?: any; errorText?: string };

/** Readable trace of every tool call. Each step opens to show exactly what was sent and returned. */
export function ToolTrace({ steps }: { steps: Step[] }) {
  return <ol className="my-2 space-y-0.5">{steps.map((s) => <Row key={s.id} s={s} />)}</ol>;
}

function Row({ s }: { s: Step }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLLIElement>(null);
  const [doing, finished, I] = TOOLS[s.name] ?? [s.name, s.name, MagnifyingGlass];
  const err = s.output?.error ?? (s.errorText ? { code: "ERROR", message: s.errorText } : null);
  const stopped = err && STOPPED[err.code];
  const running = s.state === "input-streaming" || s.state === "input-available";
  const Mark = stopped ? ShieldCheck : err ? WarningCircle : I;

  useGSAP(() => {
    if (running && !reducedMotion()) gsap.fromTo(".mark", { rotation: -14 }, { rotation: 14, duration: 0.35, repeat: -1, yoyo: true, ease: "sine.inOut" });
  }, { dependencies: [running], scope: root, revertOnUpdate: true });
  // Closed is plain CSS; GSAP only runs when someone opens or closes the row.
  const { contextSafe } = useGSAP({ scope: root });
  const toggle = contextSafe(() => {
    const next = !open;
    setOpen(next);
    gsap.to(".detail", { height: next ? "auto" : 0, autoAlpha: next ? 1 : 0, duration: secs(0.3), ease: "power2.inOut", overwrite: true });
    gsap.to(".caret", { rotation: next ? 180 : 0, duration: secs(0.3), overwrite: true });
  });

  return (
    <li ref={root}>
      <button onClick={toggle} aria-expanded={open} className="flex max-w-full items-center gap-2 rounded-lg py-1 pr-2 text-left text-[15px] text-ink-soft hover:text-ink">
        <span className={`mark grid size-6 shrink-0 place-items-center rounded-full ${stopped ? "bg-haldi text-ink" : err ? "bg-rani text-white" : running ? "bg-steel text-ink" : "bg-dhania-soft text-dhania"}`}><Mark weight="bold" size={14} /></span>
        <span className="shrink-0 font-semibold">{running ? doing : stopped ? stopped : err ? `${finished}: didn't work` : finished}</span>
        <span className="truncate">{summarise(s.input)}</span>
        <CaretDown className="caret shrink-0" weight="bold" size={12} />
      </button>
      <div className="detail invisible h-0 overflow-hidden">
        <pre className="mt-1 mb-2 ml-8 max-h-64 overflow-auto rounded-lg bg-steel-soft p-3 text-xs whitespace-pre-wrap" tabIndex={open ? 0 : -1}>
          {`${s.name}(${JSON.stringify(s.input, null, 1)})\n\n${JSON.stringify(s.output ?? s.errorText ?? "Waiting…", null, 1)?.slice(0, 3000)}`}
        </pre>
      </div>
    </li>
  );
}

const SHOW: Record<string, (v: any) => string> = {
  query: (v) => `“${v}”`, cuisine: String, max_price: (v) => `up to ₹${v}`, max_eta_min: (v) => `within ${v} min`, min_rating: (v) => `rated ${v}+`,
  spice_min: (v) => `spice ${v}+`, spice_max: (v) => `spice up to ${v}`, quantity: (v) => `× ${v}`, veg_only: (v) => (v ? "veg only" : ""),
  diet: (v) => `${v} diet`,
  avoid_allergens: (v) => (v?.length ? `without ${v.join(", ").replaceAll("_", " ")}` : ""),
};
function summarise(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input).map(([k, v]) => (v == null || v === "" ? "" : SHOW[k]?.(v) ?? "")).filter(Boolean).join(", ");
}
