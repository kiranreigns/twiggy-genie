"use client";
import { useState } from "react";

const LABEL: Record<string, string> = {
  search_restaurants: "Searching restaurants", get_menu: "Reading menu", add_to_cart: "Adding to cart", update_cart_item: "Updating cart",
  view_cart: "Checking cart", preview_order: "Preparing preview", place_order: "Placing order", track_order: "Tracking order",
  cancel_order: "Cancelling order", get_order_history: "Looking at past orders",
};

/** Readable, collapsible trace of one tool call (G1). */
export function ToolTrace({ name, state, input, output, errorText }: { name: string; state: string; input: unknown; output?: any; errorText?: string }) {
  const [open, setOpen] = useState(false);
  const err = output?.error ?? (errorText ? { code: "ERROR", message: errorText } : null);
  const blocked = err && ["CONFIRMATION_REQUIRED", "OVER_USER_LIMIT", "DIET_VIOLATION", "ALLERGEN_CONFLICT", "RESTAURANT_CLOSED"].includes(err.code);
  const running = state === "input-streaming" || state === "input-available";
  const tone = running ? "bg-stone-100 text-stone-600" : blocked ? "bg-amber-50 text-amber-800 ring-amber-200" : err ? "bg-red-50 text-red-700 ring-red-200" : "bg-sky-50 text-sky-800 ring-sky-200";
  return (
    <div className={`my-1 rounded-lg px-2 py-1 text-xs ring-1 ring-transparent ${tone}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left">
        <span>{running ? "⏳" : blocked ? "🛡️" : err ? "⚠️" : "✓"}</span>
        <span className="font-medium">{LABEL[name] ?? name}</span>
        <code className="truncate opacity-70">{summarise(input)}</code>
        {err && <span className="ml-auto shrink-0 font-mono">{err.code}</span>}
      </button>
      {open && (
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-white/70 p-2 text-[11px] text-stone-700">
          {`→ ${name}(${JSON.stringify(input, null, 1)})\n← ${JSON.stringify(output ?? errorText ?? "…", null, 1)?.slice(0, 3000)}`}
        </pre>
      )}
    </div>
  );
}

function summarise(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input as Record<string, unknown>)
    .filter(([k]) => k !== "idempotency_key")
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("|") : String(v)}`)
    .join(" ")
    .slice(0, 80);
}
