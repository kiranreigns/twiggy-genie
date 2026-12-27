export type CartLine = { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string; spice_level: number; allergens: string[] };
export type Plate = { restaurant: { id: string; name: string; is_open: boolean } | null; items: CartLine[]; item_count: number; subtotal: number; delivery_fee: number; total: number; eta_min: number | null };
/** The main order, plus any waiting from other restaurants. */
export type Cart = Plate & { other_orders: Plate[] };
export const platesOf = (c: Cart | null): Plate[] => (c ? [c, ...c.other_orders].filter((p) => p.items.length) : []);
export type Preview = { confirmation_id: string; expires_at: string; restaurant: { id: string; name: string }; items: CartLine[]; subtotal: number; delivery_fee: number; total: number; eta_min: number; deliver_to: { label: string; line: string; city: string }; requires_high_value_ack: boolean; over_budget: boolean };
export type Order = { order_id: string; status: string; restaurant: { id: string; name: string }; items: CartLine[]; total: number; eta_min: number; eta_remaining_min: number; placed_at: string; timeline: { status: string; at: string }[]; can_cancel: boolean; deliver_to: { line: string; city: string } };
export type Reorder = { cart: Cart; skipped: { name: string; reason: string }[]; price_changes: { name: string; was: number; now: number }[] };
export type SwapOption = { dish_id: string; name: string; veg_type: string; spice_level: number; price: number; prep_minutes: number; rating: number };
export type SwapOptions = Record<"milder" | "cheaper" | "faster", SwapOption[]>;
export type Profile = { user_id: string; name: string; email: string | null; diet: string; allergens: string[]; default_budget: number; address: { label: string; line: string; city: string } | null };

export async function j<T>(path: string, init?: RequestInit): Promise<T> {
  // The API rejects a request that is labelled JSON but has no body, such as a DELETE.
  const r = await fetch(path, { ...init, headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data?.error?.message ?? `HTTP ${r.status}`), { status: r.status, data });
  return data as T;
}
