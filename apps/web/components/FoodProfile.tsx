"use client";
import { Check, Prohibit } from "@phosphor-icons/react";
import { useRef } from "react";
import { gsap, secs, useGSAP } from "@/lib/gsap";
import type { Bowl } from "./Thali";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
const DIETS: [string, string][] = [["veg", "Vegetarian"], ["eggetarian", "Eggetarian"], ["jain", "Jain"], ["nonveg", "Non-vegetarian"]];
export type Taste = { diet: string; allergens: string[]; budget: number };
export const allergenName = (a: string) => a.replace("_", " ");
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Sample dishes for the plate beside the form: it shows what the chosen diet and allergens leave on the table. */
const SAMPLES: (Bowl & { type: "veg" | "egg" | "nonveg"; jain?: boolean; has: string[] })[] = [
  { id: "s1", name: "Butter Chicken", type: "nonveg", has: ["dairy"] },
  { id: "s2", name: "Masala Dosa", type: "veg", has: [] },
  { id: "s3", name: "Egg Biryani", type: "egg", has: ["egg"] },
  { id: "s4", name: "Prawn Curry", type: "nonveg", has: ["shellfish"] },
  { id: "s5", name: "Gulab Jamun", type: "veg", jain: true, has: ["dairy", "gluten"] },
  { id: "s6", name: "Veg Hakka Noodles", type: "veg", has: ["soy", "gluten"] },
  { id: "s7", name: "Peanut Chikki", type: "veg", jain: true, has: ["peanut"] },
  { id: "s8", name: "Lemon Rice", type: "veg", jain: true, has: ["peanut"] },
  { id: "s9", name: "Sprouts Chaat", type: "veg", jain: true, has: [] },
  { id: "s10", name: "Rasmalai", type: "veg", jain: true, has: ["dairy", "tree_nut"] },
  { id: "s11", name: "Jeera Rice", type: "veg", jain: true, has: [] },
];
export const samplePlate = ({ diet, allergens }: Taste): Bowl[] =>
  SAMPLES.filter((d) => (diet === "nonveg" || d.type === "veg" || (diet === "eggetarian" && d.type === "egg")) && (diet !== "jain" || d.jain) && !d.has.some((a) => allergens.includes(a))).slice(0, 7);

export function FoodProfileFields({ value, onChange }: { value: Taste; onChange: (t: Taste) => void }) {
  const budget = useRef<HTMLOutputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const toggle = (a: string) => onChange({ ...value, allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });
  const { contextSafe } = useGSAP({ scope: root });
  const pop = contextSafe((el: Element) => gsap.fromTo(el, { scale: 0.92 }, { scale: 1, duration: secs(0.45), ease: "elastic.out(1.1, 0.5)" }));
  return (
    <div ref={root} className="space-y-6">
      <fieldset>
        <legend className="mb-2 font-semibold">What do you eat?</legend>
        <div className="grid grid-cols-2 gap-2">
          {DIETS.map(([v, l]) => (
            <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border-2 px-3.5 py-2.5 transition-colors has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink ${value.diet === v ? "border-ink bg-ink text-white" : "border-steel hover:border-ink/50"}`}>
              <input type="radio" name="diet" value={v} checked={value.diet === v} onChange={(e) => { onChange({ ...value, diet: v }); pop(e.currentTarget.parentElement!); }} className="sr-only" />
              <span className="flex-1">{l}</span>{value.diet === v && <Check weight="bold" />}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 font-semibold">Anything Genie must never order?</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => {
            const on = value.allergens.includes(a);
            return (
              <button type="button" key={a} aria-pressed={on} onClick={(e) => { toggle(a); pop(e.currentTarget); }}
                className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 transition-colors ${on ? "border-rani bg-rani text-white" : "border-steel hover:border-ink/50"}`}>
                {on && <Prohibit weight="bold" aria-hidden />}{allergenName(a)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <label htmlFor="budget" className="font-semibold">Usual budget per order</label>
          <output ref={budget} htmlFor="budget" className="display num text-xl">{rupees(value.budget)}</output>
        </div>
        <input id="budget" type="range" min={100} max={3000} step={50} value={Math.min(3000, Math.max(100, value.budget))} aria-valuetext={rupees(value.budget)}
          onChange={(e) => onChange({ ...value, budget: Number(e.target.value) })} className="range" style={{ "--fill": `${((Math.min(3000, Math.max(100, value.budget)) - 100) / 2900) * 100}%` } as React.CSSProperties} />
      </div>
    </div>
  );
}
