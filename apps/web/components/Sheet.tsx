"use client";
import { X } from "@phosphor-icons/react";
import { useRef } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";

/** Bottom sheet for small screens. A native dialog, so focus trapping and Escape come from the browser. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const d = useRef<HTMLDialogElement>(null);
  const { contextSafe } = useGSAP(() => {
    if (!d.current!.open) d.current!.showModal();
    gsap.from(".body", { yPercent: 100, duration: secs(0.45), ease: "power3.out" });
  }, { scope: d });
  const close = contextSafe(() => { gsap.to(".body", { yPercent: 100, duration: secs(0.28), ease: "power2.in", onComplete: onClose }); });
  return (
    <dialog ref={d} className="sheet" aria-label={label} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === d.current) close(); }}>
      <div className="body relative mx-auto max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-3xl bg-haldi p-6 text-ink">
        <button onClick={close} aria-label="Close" className="absolute top-5 right-5 z-10 grid size-11 place-items-center rounded-full bg-white"><X weight="bold" /></button>
        {children}
      </div>
    </dialog>
  );
}
