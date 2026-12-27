"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FINE, gsap, secs } from "@/lib/gsap";
import { Katori } from "./DishArt";

export type Bowl = { id: string; name: string; quantity?: number };
type Shown = Bowl & { leaving?: boolean };
const MAX = 7;

function slot(i: number, n: number) {
  if (n === 1) return { x: 0, y: 0, scale: 1.65 };
  const inner = n === MAX && i === MAX - 1; // the seventh bowl sits in the middle
  if (inner) return { x: 0, y: 0, scale: 0.86 };
  const ring = Math.min(n, MAX - 1);
  const a = -Math.PI / 2 + (i / ring) * Math.PI * 2 + (ring === 2 ? Math.PI / 2 : 0);
  const r = ring === 2 ? 70 : ring === 3 ? 82 : ring === 4 ? 92 : 104;
  return { x: r * Math.cos(a), y: r * Math.sin(a), scale: [0, 0, 1.28, 1.22, 1.12, 1, 0.94][ring]! };
}

/** The cart as a steel thali from above. Bowls drop in, shuffle to make room, and lift off when removed. */
export function Thali({ bowls, className, delay = 0, budget, selected, onPick }: {
  bowls: Bowl[]; className?: string; delay?: number;
  /** Draws spending around the rim: coriander up to the limit, pink past it. */ budget?: { spent: number; limit: number };
  selected?: string; /** Makes each bowl a button. */ onPick?: (id: string) => void;
}) {
  const rim = useRef<SVGCircleElement>(null);
  const share = budget ? budget.spent / Math.max(1, budget.limit) : 0;
  useLayoutEffect(() => {
    if (!rim.current) return;
    gsap.to(rim.current, { ...FINE, strokeDashoffset: 1 - Math.min(1, share), stroke: share > 1 ? "#d81b60" : "#1f7a4d", autoAlpha: share > 0 ? 1 : 0, duration: secs(0.8), ease: "power3.out", overwrite: true });
  }, [share]);
  const plate = useRef<SVGGElement>(null);
  const els = useRef(new Map<string, SVGGElement>());
  const landed = useRef(new Set<string>());
  const [shown, setShown] = useState<Shown[]>([]);
  const visible = bowls.slice(0, MAX);
  const key = JSON.stringify(visible.map((b) => [b.id, b.name, b.quantity]));

  useEffect(() => {
    setShown((prev) => [...visible, ...prev.filter((p) => !visible.some((b) => b.id === p.id)).map((p) => ({ ...p, leaving: true }))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useLayoutEffect(() => {
    const live = shown.filter((b) => !b.leaving);
    let arrivals = 0;
    for (const b of shown) {
      const el = els.current.get(b.id);
      if (!el) continue;
      if (b.leaving) {
        landed.current.delete(b.id);
        gsap.to(el, {
          y: "-=70", scale: "+=0.25", autoAlpha: 0, duration: secs(0.38), ease: "power2.in", overwrite: true,
          onComplete: () => setShown((s) => s.filter((x) => !(x.id === b.id && x.leaving))),
        });
        continue;
      }
      const to = slot(live.indexOf(b), live.length);
      if (!landed.current.has(b.id)) {
        landed.current.add(b.id);
        gsap.set(el, { x: to.x, y: to.y - 60, scale: to.scale * 1.5, rotation: -35, autoAlpha: 0, svgOrigin: "0 0" });
        const at = delay + arrivals++ * 0.13;
        gsap.to(el, { ...to, rotation: 0, autoAlpha: 1, duration: secs(0.6), delay: secs(at), ease: "back.out(1.5)", overwrite: true });
        if (plate.current) gsap.fromTo(plate.current, { rotation: 0 }, { keyframes: { rotation: [0, 1.6, -1.1, 0.5, 0] }, duration: secs(0.6), delay: secs(at + 0.3), svgOrigin: "0 0", overwrite: "auto" });
      } else {
        gsap.to(el, { ...to, rotation: 0, autoAlpha: 1, duration: secs(0.5), ease: "power3.out", overwrite: true });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  useEffect(() => {
    const m = els.current;
    return () => { gsap.killTweensOf([...m.values()]); };
  }, []);

  const extra = bowls.length - visible.length;
  const label = bowls.length ? `Plate with ${bowls.map((b) => `${b.quantity ?? 1} ${b.name}`).join(", ")}` : "Empty plate";
  return (
    <svg viewBox="-200 -200 400 408" className={className} role={onPick && bowls.length ? "group" : "img"} aria-label={label}>
      <defs>
        <linearGradient id="steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f7fafb" /><stop offset=".45" stopColor="#ccd5da" /><stop offset="1" stopColor="#eaf0f2" /></linearGradient>
        <linearGradient id="steel-in" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#f3f7f8" /><stop offset=".5" stopColor="#d3dbe0" /><stop offset="1" stopColor="#c2ccd2" /></linearGradient>
      </defs>
      <circle r={190} cy={9} fill="#2b1033" fillOpacity={0.18} />
      <g ref={plate}>
        <circle r={190} fill="url(#steel)" /><circle r={174} fill="#b3bfc6" /><circle r={171} fill="url(#steel-in)" />
        {[150, 120, 88, 54].map((r) => <circle key={r} r={r} fill="none" stroke="#fff" strokeOpacity={0.38} strokeWidth={1.5} />)}
        {budget && <circle ref={rim} r={182} transform="rotate(-90)" pathLength={1} fill="none" stroke="#1f7a4d" strokeWidth={13} strokeLinecap="round" strokeDasharray="1 1" strokeDashoffset={1} style={{ visibility: "hidden" }} />}
        {shown.map((b) => (
          <g key={b.id} {...(onPick && !b.leaving ? {
            role: "button", tabIndex: 0, className: "bowl", "aria-label": `Swap ${b.name}`, "aria-pressed": selected === b.id, onClick: () => onPick(b.id),
            onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(b.id); } },
          } : {})} ref={(el) => { if (el) els.current.set(b.id, el); else els.current.delete(b.id); }} style={{ visibility: "hidden" }}>
            <circle className="halo" r={53} fill="none" stroke={selected === b.id ? "#d81b60" : "transparent"} strokeWidth={5} />
            <Katori name={b.name} />
            {(b.quantity ?? 1) > 1 && (
              <g transform="translate(35 -35)"><circle r={15} fill="#2b1033" /><text textAnchor="middle" y={5.5} fontSize={16} fontWeight={700} fill="#fff">{b.quantity}</text></g>
            )}
          </g>
        ))}
      </g>
      {extra > 0 && <text x={150} y={190} fontSize={18} fontWeight={700} fill="#2b1033" textAnchor="middle">+{extra} more</text>}
    </svg>
  );
}
