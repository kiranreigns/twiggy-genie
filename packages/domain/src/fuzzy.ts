const STOP = new Set([
  "a", "an", "the", "some", "something", "me", "i", "want", "get", "order", "from", "food", "please", "for", "of", "and",
  "with", "any", "to", "lunch", "dinner", "breakfast", "meal", "snack", "snacks",
  // Diet words: diet is applied from the profile, never matched against dish names.
  "jain", "veg", "vegetarian", "non", "nonveg", "friendly", "like", "would", "dish", "dishes", "restaurant", "restaurants", "place", "good", "nice",
]);

export function norm(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function stem(t: string): string {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 3 && t.endsWith("es") && !t.endsWith("ses")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

export function tokens(s: string): string[] {
  return norm(s).replace(/\b\w+ free\b/g, " ").split(" ").filter((t) => t && !STOP.has(t)).map(stem);
}

function trigrams(s: string): Set<string> {
  const p = `  ${norm(s)} `;
  const out = new Set<string>();
  for (let i = 0; i < p.length - 2; i++) out.add(p.slice(i, i + 3));
  return out;
}

/** Trigram similarity in [0,1] (like pg_trgm). */
export function similarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter || 1);
}

/** True if every query token appears (stemmed, substring) in the haystack. */
export function allTokensIn(queryTokens: string[], haystack: string): boolean {
  if (!queryTokens.length) return false;
  const hay = tokens(haystack).join(" ");
  return queryTokens.every((t) => hay.includes(t));
}

// Common words a user might use that map onto cuisines in this catalogue.
export const CUISINE_SYNONYMS: Record<string, string> = {
  dessert: "Desserts", sweet: "Desserts", mithai: "Desserts",
  chinese: "Chinese", indo: "Chinese",
  biryani: "Biryani",
  south: "South Indian", dosa: "South Indian", idli: "South Indian",
  north: "North Indian", punjabi: "North Indian",
  seafood: "Seafood", fish: "Seafood", coastal: "Seafood",
  street: "Street Food", chaat: "Street Food",
  healthy: "Healthy", salad: "Healthy", light: "Healthy", diet: "Healthy",
};
