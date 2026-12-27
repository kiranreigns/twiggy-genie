"use client";
import { ArrowUUpLeft } from "@phosphor-icons/react";
import { useRef } from "react";
import type { CartStore, Notice } from "@/lib/cart";
import { gsap, reducedMotion, secs, useGSAP } from "@/lib/gsap";

const SECONDS = 8;

/** Says what just changed and offers to take it back. The time left drains along the bottom; hovering or focusing holds it. */
export function NoticeBar({ notice, store, locked }: { notice: Notice; store: CartStore; locked: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const timer = useRef<gsap.core.Tween | null>(null);
  useGSAP(() => {
    gsap.from(el.current, { y: 16, scale: 0.96, autoAlpha: 0, duration: secs(0.35), ease: "back.out(1.6)" });
    if (notice.stay) return;
    // Real seconds even with reduced motion: this is a time limit, not decoration.
    timer.current = gsap.fromTo(".left", { scaleX: 1 }, { scaleX: 0, duration: SECONDS, ease: "none", onComplete: store.dismiss });
  }, { scope: el });
  const hold = () => { timer.current?.pause(); };
  const go = () => { timer.current?.resume(); };
  return (
    <div ref={el} onMouseEnter={hold} onMouseLeave={go} onFocus={hold} onBlur={go} className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-ink py-2.5 pr-2.5 pl-4 text-white">
      <p role="status" className="min-w-0 flex-1 leading-snug">{notice.text}</p>
      {notice.undo && <button disabled={locked} onClick={() => store.undo(notice)} className="btn shrink-0 bg-haldi px-3.5 py-1.5 text-ink hover:bg-white"><ArrowUUpLeft weight="bold" />Undo</button>}
      {!notice.stay && <span className={`left absolute inset-x-0 bottom-0 h-1 origin-left bg-haldi ${reducedMotion() ? "invisible" : ""}`} aria-hidden />}
    </div>
  );
}
