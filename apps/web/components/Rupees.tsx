"use client";
import { useRef } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";

const fmt = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** An amount that counts to its new value when it changes. */
export function Rupees({ value, className }: { value: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const last = useRef(value);
  const first = useRef(value); // React renders this once; GSAP owns the text afterwards
  useGSAP(() => {
    const n = { v: last.current };
    last.current = value;
    gsap.to(n, { v: value, duration: secs(0.6), ease: "power2.out", onUpdate: () => { if (el.current) el.current.textContent = fmt(n.v); }, onComplete: () => { if (el.current) el.current.textContent = fmt(value); } });
  }, [value]);
  return <span className={`num ${className ?? ""}`}><span className="sr-only">{fmt(value)}</span><span ref={el} aria-hidden>{fmt(first.current)}</span></span>;
}
