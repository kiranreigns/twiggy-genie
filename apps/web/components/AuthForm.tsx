"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { j } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["jain", "Jain"], ["nonveg", "Non-vegetarian"]];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allergens, setAllergens] = useState<string[]>([]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const body =
      mode === "login"
        ? { email: f.get("email"), password: f.get("password") }
        : {
            email: f.get("email"), password: f.get("password"), name: f.get("name"), city: f.get("city"), diet: f.get("diet"),
            allergens, default_budget: Number(f.get("budget") || 500), address_line: f.get("address") || undefined,
          };
    try {
      await j(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(body) });
      router.push("/");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const input = "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 focus:border-brand focus:outline-none";
  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-stone-200">
        <div>
          <h1 className="text-2xl font-bold"><span className="text-brand">Twiggy</span> Genie</h1>
          <p className="text-sm text-stone-500">{mode === "login" ? "Log in to order with Genie." : "Create your account and food profile."}</p>
        </div>
        {mode === "signup" && <input name="name" required placeholder="Your name" className={input} />}
        <input name="email" type="email" required placeholder="Email" autoComplete="email" className={input} />
        <input name="password" type="password" required minLength={8} placeholder="Password (min 8 chars)" autoComplete={mode === "login" ? "current-password" : "new-password"} className={input} />
        {mode === "signup" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <select name="city" className={input} defaultValue="Bengaluru">{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
              <select name="diet" className={input} defaultValue="veg">{DIETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </div>
            <input name="address" placeholder="Delivery address (e.g. 12 MG Road)" className={input} />
            <input name="budget" type="number" min={50} max={50000} defaultValue={500} placeholder="Default budget ₹" className={input} />
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Allergens</legend>
              <div className="flex flex-wrap gap-2">
                {ALLERGENS.map((a) => (
                  <button type="button" key={a} onClick={() => setAllergens((s) => (s.includes(a) ? s.filter((x) => x !== a) : [...s, a]))}
                    className={`rounded-full px-3 py-1 text-sm ring-1 ${allergens.includes(a) ? "bg-red-50 text-red-700 ring-red-300" : "ring-stone-300"}`}>
                    {a.replace("_", " ")}
                  </button>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-brand py-2 font-semibold text-white hover:bg-brand-dark disabled:opacity-60">
          {busy ? "…" : mode === "login" ? "Log in" : "Create account"}
        </button>
        <p className="text-center text-sm text-stone-500">
          {mode === "login" ? <>New here? <a className="text-brand" href="/signup">Sign up</a></> : <>Have an account? <a className="text-brand" href="/login">Log in</a></>}
        </p>
      </form>
    </main>
  );
}
