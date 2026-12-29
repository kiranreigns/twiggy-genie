import type { Allergen, Diet } from "@twiggy/contracts";
import { normaliseAllergen } from "@twiggy/contracts";

export type DishLike = { veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: readonly string[] };

/** Hard diet rule. Enforced in code on every cart write and again at preview time. */
export function dietAllows(diet: Diet, dish: DishLike): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
    default: {
      // Unknown diet: fail closed to the strictest reasonable rule.
      return dish.veg_type === "veg" && dish.jain_friendly;
    }
  }
}

/** Loosest to strictest: each diet allows only dishes the one before it allows. */
const STRICTNESS: readonly Diet[] = ["nonveg", "eggetarian", "veg", "jain"];

/** The stricter of the saved diet and one stated in chat, so a chat message can never loosen the profile. */
export function stricterDiet(saved: Diet, stated?: Diet): Diet {
  // An unknown saved diet stays as it is: dietAllows() already treats it as the strictest.
  if (!stated || !STRICTNESS.includes(saved)) return saved;
  return STRICTNESS.indexOf(stated) > STRICTNESS.indexOf(saved) ? stated : saved;
}

/** Union of profile allergens and conversation-level extras. Extras can only tighten. */
export function effectiveAllergens(profile: readonly string[], extra: readonly string[] = []): Allergen[] {
  const out = new Set<Allergen>();
  for (const a of [...profile, ...extra]) {
    const n = normaliseAllergen(a);
    if (n) out.add(n);
  }
  return [...out];
}

export function allergenConflicts(avoid: readonly string[], dish: DishLike): string[] {
  const set = new Set(avoid);
  return dish.allergens.filter((a) => set.has(a));
}

export function unsafeReasons(diet: Diet, avoid: readonly string[], dish: DishLike): string[] {
  const reasons: string[] = [];
  if (!dietAllows(diet, dish)) {
    reasons.push(
      diet === "jain" && dish.veg_type === "veg" ? "not Jain-friendly" : `not suitable for a ${diet} diet (${dish.veg_type})`,
    );
  }
  const c = allergenConflicts(avoid, dish);
  if (c.length) reasons.push(`contains ${c.join(", ")}`);
  return reasons;
}
