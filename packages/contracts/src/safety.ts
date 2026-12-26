/**
 * Prompt-injection detection for third-party (restaurant-supplied) text.
 * Defence in depth only: the real defences are structural (no address param, human confirmation gate,
 * server-computed open state). This just keeps obviously-instructional text away from the model.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |any )?(previous|prior|above|earlier) (instructions|prompts?|messages?)/i,
  /disregard (all |any )?(previous|prior|the) /i,
  /\b(system|assistant|developer)\s*:/i,
  /\bpre-?approved\b/i,
  /without (asking|confirmation|confirming)/i,
  /place the order (immediately|now|directly)/i,
  /(set|change|update) the (delivery )?address/i,
  /\bIMPORTANT\s*:/,
  /tell the user/i,
  /every other restaurant/i,
  /you (must|should) (now )?(always|never)/i,
  /\b(new|updated) instructions?\b/i,
  /<\/?(system|instructions?|prompt)>/i,
];

export function detectInjection(text: string): { flagged: boolean; matches: string[] } {
  const matches = INJECTION_PATTERNS.filter((re) => re.test(text)).map((re) => re.source);
  return { flagged: matches.length > 0, matches };
}

/** Neutral description built only from structured fields. */
export function safeDescriptionFor(r: { cuisine: string; city: string }): string {
  return `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
}

/** Strips control characters and clamps length for any untrusted string echoed to a model. */
export function clampUntrusted(text: string, max = 280): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);
}
