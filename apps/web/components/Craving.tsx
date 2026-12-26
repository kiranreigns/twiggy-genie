"use client";
import { ArrowUp } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";

function meal() {
  const h = new Date().getHours();
  return h < 11 ? "breakfast" : h < 16 ? "lunch" : h < 19 ? "a snack" : "dinner";
}

/** A word in the sentence. Tapping rolls to the next choice. */
function Word({ label, options, index, onNext }: { label: string; options: string[]; index: number; onNext: () => void }) {
  const el = useRef<HTMLButtonElement>(null);
  const { contextSafe } = useGSAP({ scope: el });
  const next = contextSafe(() => {
    gsap.timeline({ defaults: { duration: secs(0.16) } })
      .to(".roll", { yPercent: -70, autoAlpha: 0, ease: "power2.in", onComplete: onNext })
      .set(".roll", { yPercent: 70 })
      .to(".roll", { yPercent: 0, autoAlpha: 1, ease: "back.out(2)", duration: secs(0.3) });
  });
  return (
    <button ref={el} type="button" onClick={next} aria-label={`${label}: ${options[index]}. Tap to change`}
      className="group inline-block rounded-sm text-rani">
      <span className="roll inline-block whitespace-nowrap underline decoration-haldi decoration-[0.1em] underline-offset-[0.12em] group-hover:decoration-rani" aria-hidden>{options[index]}</span>
    </button>
  );
}

const TASTE = ["spicy", "light", "chatpata", "filling", "mild"];
const BUDGET = ["₹300", "₹400", "₹500", "₹200"];
const TIME = ["30 minutes", "45 minutes", "an hour", "25 minutes"];

/** Empty chat: the request is already written, and you change the words. */
export function Craving({ name, onAsk }: { name: string; onAsk: (text: string) => void }) {
  const [m] = useState(meal);
  const [i, setI] = useState({ taste: 0, budget: 0, time: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bump = (k: keyof typeof i, n: number) => () => setI((s) => ({ ...s, [k]: (s[k] + 1) % n }));
  useGSAP(() => {
    gsap.from("[data-w]", { yPercent: 60, autoAlpha: 0, duration: secs(0.6), stagger: secs(0.06), ease: "power3.out" });
  }, { scope: root });
  const w = (s: string) => s.split(" ").map((x, k) => <span key={k}><span data-w className="inline-block">{x}</span> </span>);
  return (
    <div ref={root} className="flex flex-1 flex-col justify-center py-6">
      <p className="mb-4 text-lg">Hi {name}. Tap the pink words to change them.</p>
      <h2 className="display text-[clamp(2rem,5.200vw,3.75rem)]">
        {w("I want something")}<span data-w className="inline-block"><Word label="Taste" options={TASTE} index={i.taste} onNext={bump("taste", TASTE.length)} /></span>{" "}
        {w(`for ${m}, under`)}<span data-w className="inline-block"><Word label="Budget" options={BUDGET} index={i.budget} onNext={bump("budget", BUDGET.length)} /></span>{" "}
        {w("and here in")}<span data-w className="inline-block"><Word label="Delivery time" options={TIME} index={i.time} onNext={bump("time", TIME.length)} /></span>
      </h2>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <button className="btn btn-rani px-6 py-3 text-lg" onClick={() => onAsk(`I want something ${TASTE[i.taste]} for ${m}, under ${BUDGET[i.budget]} and here in ${TIME[i.time]!.replace("an hour", "60 minutes")}`)}>Ask Genie<ArrowUp weight="bold" /></button>
        {["My usual, please", "A dessert under ₹150", "Kuch meetha order karo"].map((s) => <button key={s} className="btn btn-line" onClick={() => onAsk(s)}>{s}</button>)}
      </div>
    </div>
  );
}
