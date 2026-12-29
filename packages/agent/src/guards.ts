/**
 * Deterministic guardrail primitives used by the Genie agent. These run in code, outside the model,
 * so neither the model nor text injected via tool results can talk its way around them.
 */
import { HIGH_VALUE_THRESHOLD, normaliseAllergen, type Allergen, type Diet } from "@twiggy/contracts";

/** Phrases that mean "yes, place it". At least one must be present. */
const YES_PHRASES = [
  "yes", "yep", "yeah", "yup", "ya", "y", "sure", "ok", "okay", "confirm", "confirmed", "go ahead", "place it", "place the order",
  "place order", "place my order", "do it", "proceed", "sounds good", "looks good", "perfect", "go for it", "order it", "book it",
  "haan", "han", "haa", "theek hai", "thik hai", "kar do", "kardo", "chalega", "bilkul",
].sort((a, b) => b.length - a.length);
/** Harmless words allowed around a yes. Anything else means the message says more than "yes". */
const FILLER = new Set(["please", "pls", "thanks", "thank", "you", "i", "am", "i'm", "im", "ji", "it", "the", "order", "now", "genie", "absolutely", "definitely"]);

/**
 * True only for a clear, unconditional "yes". This directly authorises spending money, so it is an ALLOWLIST:
 * every word must be a known yes-phrase or harmless filler. Questions ("is that ok?"), numbers ("yes 2 of them")
 * and any extra content ("yes but less spicy") are NOT approvals.
 */
export function isAffirmative(text: string): boolean {
  if (/[?\d]/.test(text)) return false;
  let t = ` ${text.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{M}'\s]/gu, " ").replace(/\s+/g, " ").trim()} `;
  let found = false;
  for (const p of YES_PHRASES) {
    while (t.includes(` ${p} `)) {
      found = true;
      t = t.replace(` ${p} `, "  ");
    }
  }
  if (!found) return false;
  if (/^\s*you\b/.test(t) && !/thank/.test(t)) return false; // "you sure"
  return t.split(/\s+/).filter(Boolean).every((w) => FILLER.has(w));
}

/**
 * True when a reply ends by asking the user to choose or change something ("Should I replace the cart?").
 * A "yes" to that is not a "yes" to the bill, so such a reply must never leave an approvable preview behind.
 */
export function asksForAChange(text: string): boolean {
  const q = text.replace(/[*_]/g, "").match(/[^.!?\n]*\?/g)?.at(-1);
  return !!q && /\b(replace|instead|swap|switch|drop|remove|add|another|other|different|which|or)\b/i.test(q);
}

export type PendingPreview = { confirmation_id: string; total: number; requires_high_value_ack: boolean; turn: number; restaurant: string; restaurant_id: string };
export type GateDecision =
  | { action: "place"; confirmation_ids: string[]; high_value_ack: boolean }
  | { action: "recheck_high_value"; confirmation_ids: string[]; total: number }
  /** A bare yes with several bills open: ask which one, never guess. */
  | { action: "ask_which" }
  | { action: "none" };
export type GateState = {
  turn: number;
  pendings?: PendingPreview[];
  /** Set when code asked for a second yes; says exactly which bills that yes covers. */
  highValueAsked?: { turn: number; confirmation_ids: string[] };
  whichAskedTurn?: number;
};

const words = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}'?]+/gu, " ").trim()} `;
const WHICH_FILLER = new Set(["#", "the", "order", "one", "please", "and", "only", "just"]);
const ALL_BILLS = / (?:(?:to|for) )?(?:both|all|dono|all three)(?: (?:of them|orders|bills|of these))? /;

/**
 * The human-confirmation gate. A "yes" only counts if it answers the message IMMEDIATELY before it: the preview
 * (or the > ₹2,000 re-check). A later "yes" may be answering some other question, so it never places an order.
 * With several bills open, the yes must say which: a restaurant's name, or "both".
 */
export function decideApproval(s: GateState, text: string): GateDecision {
  const prev = s.turn - 1;
  const live = (s.pendings ?? []).filter((p) => p.turn === prev);
  if (!live.length) return { action: "none" };
  if (s.highValueAsked?.turn === prev && isAffirmative(text)) {
    const ids = s.highValueAsked.confirmation_ids.filter((id) => live.some((p) => p.confirmation_id === id));
    return ids.length ? { action: "place", confirmation_ids: ids, high_value_ack: true } : { action: "none" };
  }
  // Swap the bills' names for a marker first, so what is left can be judged by the same strict yes rule.
  let rest = words(text);
  const named = live.filter((p) => {
    const n = words(p.restaurant);
    if (!rest.includes(n)) return false;
    rest = rest.replace(n, " # ");
    return true;
  });
  const all = live.length > 1 && ALL_BILLS.test(rest);
  if (all) rest = rest.replace(ALL_BILLS, " # ");
  // "Both" or just a name is a full answer only when the last message asked which bill to place.
  const answersWhich = s.whichAskedTurn === prev && (all || named.length > 0) && !rest.split(" ").some((w) => w && !WHICH_FILLER.has(w));
  if (!answersWhich && !["", "it"].some((word) => isAffirmative(rest.replace(/ (?:from|for|to|and) (?=#)/g, " ").replace(/#/g, word)))) return { action: "none" };
  const chosen = all ? live : named.length ? named : live;
  if (chosen.length > 1 && !all && named.length < 2) return { action: "ask_which" };
  const total = chosen.reduce((sum, p) => sum + p.total, 0);
  const confirmation_ids = chosen.map((p) => p.confirmation_id);
  // Splitting a large spend over several bills does not avoid the second yes.
  if (total > HIGH_VALUE_THRESHOLD || chosen.some((p) => p.requires_high_value_ack)) return { action: "recheck_high_value", confirmation_ids, total };
  return { action: "place", confirmation_ids, high_value_ack: false };
}

export type SessionConstraints = {
  avoid_allergens: Allergen[];
  /** A diet stated in chat. The server applies it only if it is stricter than the saved one. Lasts for the conversation. */
  diet?: Diet;
  /** Budget and ETA limits apply to the order being built; they are cleared once it is placed. */
  max_total?: number;
  max_eta_min?: number;
};

const ALLERGEN_WORDS =
  "peanuts?|groundnuts?|tree ?nuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|cheese|paneer|gluten|wheat|soya?|soybeans?|eggs?|shellfish|prawns?|shrimps?|crabs?|lobsters?";

const DIET_WORDS: [RegExp, Diet][] = [
  [/^jain$/, "jain"],
  [/^(?:veg|vegetarian|veggie|shakahari|vegan)$/, "veg"],
  [/^(?:eggetarian|eggitarian)$/, "eggetarian"],
  [/^nonveg$/, "nonveg"],
];
const DIET = "(jain|vegetarian|veggie|vegan|veg|shakahari|eggetarian|eggitarian|nonveg)\\b";
const DIET_STATEMENTS = [
  // "I'm vegetarian", "we are all pure veg today"
  `\\b(?:i'?m|i am|we'?re|we are)\\s+(?:(?:a|an|all|both|strict|strictly|pure|only|now|today|also|actually|currently|eating)\\s+)*${DIET}`,
  // "only veg", "I only eat veg", "pure veg", "sirf veg"
  `(?<!\\bnot )(?<!\\bnot just )\\b(?:only|strictly|pure|sirf)\\s+(?:(?:eat|eating|want|have)\\s+)?${DIET}`,
  // "veg only", "jain food only"
  `\\b${DIET}(?:\\s+(?:food|dishes|items|options))?\\s+only\\b`,
  // "main veg hoon", "hum jain hain", "main shakahari khata hoon"
  `\\b(?:main|mai|hum)\\s+(?:\\w+\\s+)?${DIET}\\s+(?:hoon|hun|hu|hain|kha)`,
].map((p) => new RegExp(p, "g"));

/**
 * A diet the user states about themselves ("I'm vegetarian today", "veg only"), "profile" if they take one back, or undefined.
 * Naming a dish ("a veg biryani") says nothing about everything else they eat, so it is not a diet.
 */
export function statedDiet(text: string): Diet | "profile" | undefined {
  const t = text.toLowerCase().replace(/’/g, "'").replace(/\bnon[\s-]*veg(?:etarian|gie)?\b/g, "nonveg");
  const said = new Set<Diet>();
  for (const re of DIET_STATEMENTS) for (const m of t.matchAll(re)) said.add(DIET_WORDS.find(([w]) => w.test(m[1]!))![1]);
  if (/\b(?:no|without|avoid|avoiding|don'?t eat|can'?t eat|can'?t have|not eating)\s+(?:any\s+)?nonveg\b/.test(t)) said.add("veg");
  if (/\b(?:no|without|avoid|avoiding|don'?t eat|can'?t eat|can'?t have|not eating)\s+(?:any\s+)?meat\b/.test(t)) said.add("eggetarian");
  for (const d of ["jain", "veg", "eggetarian"] as const) if (said.has(d)) return d;
  const takenBack = said.has("nonveg") || /\bnonveg\s+(?:is\s+|also\s+)*(?:ok|okay|fine|chalega)\b/.test(t) || /\bi(?:'?m| am) not (?:a |an )?(?:jain|veg|vegetarian|vegan|eggetarian)\b/.test(t);
  return takenBack ? "profile" : undefined;
}

/**
 * Pulls hard constraints out of a user message.
 * Allergens only ever accumulate (never loosen). Diet, budget and ETA take the user's latest explicit statement:
 * only the user (never tool/restaurant text) can author these messages, so raising a budget is legitimate.
 */
export function extractConstraints(text: string, prev: SessionConstraints = { avoid_allergens: [] }): SessionConstraints {
  const t = text.toLowerCase().replace(/’/g, "'");
  const out: SessionConstraints = { ...prev, avoid_allergens: [...prev.avoid_allergens] };
  const add = (raw: string) => {
    const a = normaliseAllergen(raw.replace(/\s+/g, "_"));
    if (a && !out.avoid_allergens.includes(a)) out.avoid_allergens.push(a);
  };
  // "no peanuts", "without dairy", "allergic to soy", "avoid eggs", "nut-free", "gluten free"
  const patterns = [
    new RegExp(`\\b(?:no|without|avoid|avoiding|exclude|skip|minus|bina)\\s+(?:any\\s+)?(${ALLERGEN_WORDS})\\b`, "g"),
    new RegExp(`\\ballerg(?:ic|y|ies)\\s+(?:to|of)?\\s*(${ALLERGEN_WORDS})\\b`, "g"),
    new RegExp(`\\b(${ALLERGEN_WORDS})[\\s-]*(?:free|allergy|allergic)\\b`, "g"),
    new RegExp(`\\bcan'?t (?:have|eat)\\s+(${ALLERGEN_WORDS})\\b`, "g"),
  ];
  for (const re of patterns) for (const m of t.matchAll(re)) add(m[1]!);
  // also "allergic to soy and peanuts"
  for (const m of t.matchAll(new RegExp(`\\ballerg\\w*\\s+(?:to\\s+)?(?:[a-z ]+?)(?:and|,)\\s*(${ALLERGEN_WORDS})\\b`, "g"))) add(m[1]!);

  const diet = statedDiet(text);
  if (diet) out.diet = diet === "profile" ? undefined : diet;
  if (diet === "veg" && /\bvegan\b/.test(t)) add("dairy"); // there is no vegan diet in the data; veg without dairy is the closest rule

  // budget: "under 300", "below ₹300", "within rs 300", "less than 300", "max 300", "300 rupees or less"
  const money = /(?:under|below|within|less than|max(?:imum)?|upto|up to|not more than|budget(?: of| is)?|<)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|mins|minutes))/g;
  // The user may explicitly lift their own limit.
  if (/\b(?:ignore|forget|regardless of|remove|drop|no)\s+(?:the |my |any )?(?:budget|price|limit)(?: limit)?\b|\bbudget (?:doesn'?t|does not) matter\b|\bany budget\b/.test(t)) out.max_total = undefined;
  // The same with the number first: "300 ke andar", "300 se kam", "300 tak", "300 rupees or less", "300 max".
  const moneyFirst = /(?<![\d.])(\d{2,6})\s*(?:₹|rs\.?|inr|rupees?|rupaye|rupaiye|rupay)?\s*(?:(?:ke|k)\s+(?:andar|under|neeche|niche)|se\s+(?:kam|neeche|niche)|tak|or\s+(?:less|under|below)|max(?:imum)?)\b/g;
  const moneyVals = [...t.matchAll(money), ...t.matchAll(moneyFirst)].map((m) => Number(m[1]));
  if (moneyVals.length) out.max_total = Math.min(...moneyVals);
  // ETA: "in 30 minutes", "within 30 mins", "under 45 min", "30 min delivery"
  const eta = /(?:in|within|under|below|less than|max)?\s*(\d{1,3})\s*(?:mins?|minutes?)\b/g;
  const etaVals = [...t.matchAll(eta)].map((m) => Number(m[1])).filter((v) => v >= 10 && v <= 180);
  if (etaVals.length) out.max_eta_min = Math.min(...etaVals);
  return out;
}
