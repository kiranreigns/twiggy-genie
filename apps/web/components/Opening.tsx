"use client";
import { useEffect, useState } from "react";
import { Logo } from "./Logo";
import { Thali } from "./Thali";

const SLOW_MS = 6000;

/** The screen while your profile and chat load: the real frame, so nothing moves when they arrive, and a lamp being rubbed.
 *  Animated in CSS rather than GSAP because it is in the first HTML and has to move before any script runs. */
export function Opening() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), SLOW_MS); return () => clearTimeout(t); }, []);
  return (
    <div className="grid h-dvh grid-cols-1 lg:grid-cols-[minmax(0,1fr)_410px]">
      <div className="flex min-h-0 min-w-0 flex-col">
        <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Logo className="h-11 sm:h-14" />
            <div>
              <p className="display text-[17px] whitespace-nowrap sm:text-xl">Twiggy Genie</p>
              <span className="bone my-1 block h-3 w-36 bg-steel sm:w-52" />
            </div>
          </div>
          <div className="flex shrink-0 gap-4 sm:gap-6" aria-hidden>{["", "sm:w-16", "sm:w-20", "sm:w-16"].map((w, i) => <span key={i} className={`bone h-5 w-5 bg-steel ${w}`} />)}</div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="summon relative h-40 sm:h-52" aria-hidden>
            <Logo className="lamp h-full" />
            <svg viewBox="66 14 402 466" className="absolute inset-0 size-full overflow-visible">
              {[70, 104, 138].map((x) => <path key={x} className="puff" d={`M${x} 312c-22-24 22-40 0-66s16-32 2-54`} pathLength={1} fill="none" stroke="#d81b60" strokeWidth={11} strokeLinecap="round" />)}
            </svg>
          </div>
          <div role="status" className="mt-6 min-h-[5.5rem]">
            <p className="display text-2xl">{slow ? "Genie is waking up" : "Rubbing the lamp"}</p>
            {slow && <p className="mt-2 max-w-[36ch] text-ink-soft">The kitchen was asleep. This can take up to a minute.</p>}
          </div>
        </main>

        <div className="px-4 pt-2 pb-4 sm:px-8 sm:pb-6" aria-hidden>
          <div className="flex h-[60px] max-w-3xl items-center justify-between rounded-[28px] border-2 border-steel p-1.5"><span className="bone ml-3 h-3 w-44 bg-steel" /><span className="size-11 rounded-full bg-steel" /></div>
        </div>
      </div>
      <aside aria-hidden className="hidden min-h-0 flex-col gap-5 overflow-hidden bg-haldi p-7 lg:flex">
        <Thali bowls={[]} className="mx-auto w-full max-w-[340px] shrink-0" />
        <div className="space-y-3"><span className="bone block h-6 w-56 bg-ink/15" /><span className="bone block h-3 w-72 max-w-full bg-ink/15" /></div>
      </aside>
    </div>
  );
}
