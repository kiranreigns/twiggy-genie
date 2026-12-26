/** Interactive terminal chat with Genie: npm run chat -- --diet veg --city Bengaluru --allergens peanut */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { GenieSession } from "./session";

const { values } = parseArgs({
  options: { diet: { type: "string", default: "veg" }, city: { type: "string", default: "Bengaluru" }, allergens: { type: "string", default: "" }, budget: { type: "string", default: "500" } },
});
const base = process.env.TWIGGY_API_URL ?? "http://localhost:4000";
const res = await fetch(`${base}/api/eval/token`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ diet: values.diet, city: values.city, allergens: values.allergens ? values.allergens.split(",") : [], budget: Number(values.budget) }),
});
const { token } = (await res.json()) as { token: string };
const genie = await GenieSession.create({ mcpUrl: `${base}/mcp`, token });
console.log(`Genie (${genie.model}) — ${values.diet} in ${values.city}. Ctrl+C to quit.\n`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
for (;;) {
  const q = await rl.question("you> ");
  const r = await genie.turn(q);
  for (const t of r.toolCalls) console.log(`  · ${t.name} ${JSON.stringify(t.input)} -> ${t.ok ? "ok" : t.code}${t.blocked ? " (blocked by guard)" : ""}`);
  console.log(`genie> ${r.text}\n  [${r.latencyMs} ms, ${r.usage.inputTokens}/${r.usage.outputTokens} tok]\n`);
}
