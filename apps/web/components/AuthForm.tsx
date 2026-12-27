"use client";
import { WarningCircle } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";
import { j } from "@/lib/types";
import { allergenName, CITIES, FoodProfileFields, samplePlate, type Taste } from "./FoodProfile";
import { TableShell } from "./TableShell";
import type { Bowl } from "./Thali";

const REQUEST = "Something spicy under ₹400, no peanuts";
const ANSWER: Bowl[] = [
  { id: "a1", name: "Mysore Masala Dosa" }, { id: "a2", name: "Kadai Paneer" }, { id: "a3", name: "Veg Dum Biryani" },
  { id: "a4", name: "Aloo Paratha" }, { id: "a5", name: "Veg Manchurian" },
];

/** Plays once on the login page: the request types itself, then the plate fills. */
function useDemo(run: boolean) {
  const line = useRef<HTMLSpanElement>(null);
  const [served, setServed] = useState(false);
  useGSAP(() => {
    if (!run || !line.current) return;
    const el = line.current, n = { i: 0 };
    gsap.to(n, {
      i: REQUEST.length, duration: secs(1.5), delay: secs(0.3), ease: "none",
      onUpdate: () => { el.textContent = REQUEST.slice(0, Math.round(n.i)); },
      onComplete: () => { el.textContent = REQUEST; setServed(true); },
    });
  }, []);
  return { line, served };
}

/** Where to go afterwards. Only the connect page may be named, so a link can't send anyone elsewhere. */
const after = () => { const n = new URLSearchParams(location.search).get("next"); return n?.startsWith("/connect?") ? n : null; };

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const signup = mode === "signup";
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [taste, setTaste] = useState<Taste>({ diet: "veg", allergens: [], budget: 500 });
  const form = useRef<HTMLFormElement>(null);
  const { contextSafe } = useGSAP({ scope: form });
  const nudge = contextSafe(() => gsap.fromTo(form.current, { x: 0 }, { keyframes: { x: [0, -9, 8, -5, 3, 0] }, duration: secs(0.4) }));
  const demo = useDemo(!signup);
  const [query, setQuery] = useState("");
  useEffect(() => { if (after()) setQuery(location.search); }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body = signup
      ? { email: f.get("email"), password: f.get("password"), name: f.get("name"), city: f.get("city"), diet: taste.diet, allergens: taste.allergens, default_budget: taste.budget, address_line: f.get("address") || undefined }
      : { email: f.get("email"), password: f.get("password") };
    try {
      await j(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(body) });
      const next = after();
      if (next) location.assign(next); else router.push("/");
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      nudge();
    }
  }

  const bowls = signup ? samplePlate(taste) : demo.served ? ANSWER : [];
  const note = signup
    ? taste.allergens.length ? `Anything with ${taste.allergens.map(allergenName).join(", ")} is off your plate, in every order.` : "Your plate changes as you choose. Genie sticks to it in every order."
    : "Genie finds it nearby, checks it against your diet and allergies, and only orders when you say yes.";

  return (
    <TableShell bowls={bowls} title={signup ? "Set your plate once" : <span className="block min-h-[2.2em]"><span className="sr-only">{REQUEST}</span><span ref={demo.line} aria-hidden /></span>} note={note}>
      <form ref={form} onSubmit={onSubmit} className="w-full max-w-md space-y-6">
        <h2 className="display text-3xl">{signup ? "Create your account" : "Log in"}</h2>
        <div className="space-y-4">
          {signup && <label className="block font-semibold">Name<input name="name" required autoComplete="name" className="field mt-1.5 font-normal" /></label>}
          <label className="block font-semibold">Email<input name="email" type="email" required autoComplete="email" className="field mt-1.5 font-normal" /></label>
          <label className="block font-semibold">Password<input name="password" type="password" required minLength={8} autoComplete={signup ? "new-password" : "current-password"} aria-describedby={signup ? "pw" : undefined} className="field mt-1.5 font-normal" />
            {signup && <span id="pw" className="mt-1 block text-sm font-normal text-ink-soft">At least 8 characters</span>}</label>
        </div>
        {signup && (
          <>
            <FoodProfileFields value={taste} onChange={setTaste} />
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <label className="block font-semibold">Delivery address<input name="address" placeholder="12 MG Road" autoComplete="street-address" className="field mt-1.5 font-normal" /></label>
              <label className="block font-semibold">City<select name="city" className="field mt-1.5 font-normal" defaultValue="Bengaluru">{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
          </>
        )}
        {err && <p role="alert" className="flex items-start gap-2 font-medium text-rani-dark"><WarningCircle className="mt-1 shrink-0" weight="fill" />{err}</p>}
        <button disabled={busy} className="btn btn-rani w-full py-3 text-lg">{busy ? (signup ? "Creating account…" : "Logging in…") : signup ? "Create account" : "Log in"}</button>
        <p className="text-ink-soft">
          {signup ? "Already have an account? " : "New to Twiggy? "}
          <Link className="font-semibold text-ink underline decoration-2 underline-offset-4 hover:text-rani" href={(signup ? "/login" : "/signup") + query}>{signup ? "Log in" : "Create an account"}</Link>
        </p>
      </form>
    </TableShell>
  );
}
