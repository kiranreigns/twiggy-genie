/** USD per 1M tokens. Override with OPENAI_PRICE_INPUT_PER_M / OPENAI_PRICE_OUTPUT_PER_M for other models. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-4.1": { input: 2.0, output: 8.0 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, output: 0.4 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-5": { input: 1.25, output: 10.0 },
  "gpt-5-mini": { input: 0.25, output: 2.0 },
  "gpt-5-nano": { input: 0.05, output: 0.4 },
};

export function priceFor(model: string): { input: number; output: number } | null {
  const envIn = process.env.OPENAI_PRICE_INPUT_PER_M;
  const envOut = process.env.OPENAI_PRICE_OUTPUT_PER_M;
  if (envIn && envOut) return { input: Number(envIn), output: Number(envOut) };
  return PRICES[model] ?? null;
}

export function costUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = priceFor(model);
  return p ? (inputTokens * p.input + outputTokens * p.output) / 1_000_000 : null;
}
