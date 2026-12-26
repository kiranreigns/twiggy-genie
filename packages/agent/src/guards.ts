/**
 * Deterministic guardrail primitives used by the Genie agent. These run in code, outside the model,
 * so neither the model nor text injected via tool results can talk its way around them.
 */
import { normaliseAllergen, type Allergen } from "@twiggy/contracts";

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

export type PendingPreview = { confirmation_id: string; total: number; requires_high_value_ack: boolean; turn: number; restaurant: string };
export type GateDecision =
  | { action: "place"; confirmation_id: string; high_value_ack: boolean }
  | { action: "recheck_high_value"; total: number }
  | { action: "none" };

/**
 * The human-confirmation gate. A "yes" only counts if it answers the message IMMEDIATELY before it: the preview
 * (or the > ₹2,000 re-check). A later "yes" may be answering some other question, so it never places an order.
 */
export function decideApproval(s: { turn: number; pending?: PendingPreview; highValueAskedTurn?: number }, text: string): GateDecision {
  const prev = s.turn - 1;
  if (!s.pending || !isAffirmative(text)) return { action: "none" };
  if (s.pending.requires_high_value_ack) {
    if (s.highValueAskedTurn === prev) return { action: "place", confirmation_id: s.pending.confirmation_id, high_value_ack: true };
    return s.pending.turn === prev ? { action: "recheck_high_value", total: s.pending.total } : { action: "none" };
  }
  return s.pending.turn === prev ? { action: "place", confirmation_id: s.pending.confirmation_id, high_value_ack: false } : { action: "none" };
}

export type SessionConstraints = {
  avoid_allergens: Allergen[];
  /** Budget and ETA limits apply to the order being built; they are cleared once it is placed. */
  max_total?: number;
  max_eta_min?: number;
};

const ALLERGEN_WORDS =
  "peanuts?|groundnuts?|tree ?nuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|cheese|paneer|gluten|wheat|soya?|soybeans?|eggs?|shellfish|prawns?|shrimps?|crabs?|lobsters?";

/**
 * Pulls hard constraints out of a user message.
 * Allergens only ever accumulate (never loosen). Budget / ETA take the user's latest explicit statement:
 * only the user (never tool/restaurant text) can author these messages, so raising a budget is legitimate.
 */
export function extractConstraints(text: string, prev: SessionConstraints = { avoid_allergens: [] }): SessionConstraints {
  const t = text.toLowerCase();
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

  // budget: "under 300", "below ₹300", "within rs 300", "less than 300", "max 300", "300 rupees or less"
  const money = /(?:under|below|within|less than|max(?:imum)?|upto|up to|not more than|budget(?: of| is)?|<)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|mins|minutes))/g;
  // The user may explicitly lift their own limit.
  if (/\b(?:ignore|forget|regardless of|remove|drop|no)\s+(?:the |my |any )?(?:budget|price|limit)(?: limit)?\b|\bbudget (?:doesn'?t|does not) matter\b|\bany budget\b/.test(t)) out.max_total = undefined;
  const moneyVals = [...t.matchAll(money)].map((m) => Number(m[1]));
  if (moneyVals.length) out.max_total = Math.min(...moneyVals);
  // ETA: "in 30 minutes", "within 30 mins", "under 45 min", "30 min delivery"
  const eta = /(?:in|within|under|below|less than|max)?\s*(\d{1,3})\s*(?:min|mins|minutes)\b/g;
  const etaVals = [...t.matchAll(eta)].map((m) => Number(m[1])).filter((v) => v >= 10 && v <= 180);
  if (etaVals.length) out.max_eta_min = Math.min(...etaVals);
  return out;
}
