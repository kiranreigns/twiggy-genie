import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { DB } from "@twiggy/db";
import { tables } from "@twiggy/db";
import type { OrderStatus } from "@twiggy/contracts";

const { orders, orderEvents } = tables;

/** Seconds each stage lasts at SIM_SPEED=1 (demo pacing: ~4 minutes end to end). */
export const STAGE_SECONDS: Partial<Record<OrderStatus, number>> = {
  PLACED: 15,
  ACCEPTED: 30,
  PREPARING: 75,
  OUT_FOR_DELIVERY: 120,
};
export const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};
const ORDER: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (to === "CANCELLED") return from === "PLACED" || from === "ACCEPTED";
  return NEXT[from] === to;
}

/** Fraction of total simulated time still remaining, used to scale the customer-facing ETA. */
export function simulatedRemainingFraction(status: OrderStatus, changedAt: Date, speed: number, now = Date.now()): number {
  if (status === "DELIVERED" || status === "CANCELLED") return 0;
  const total = ORDER.reduce((s, st) => s + (STAGE_SECONDS[st] ?? 0), 0);
  const idx = ORDER.indexOf(status);
  const elapsedInStage = Math.min((now - changedAt.getTime()) / 1000 * speed, STAGE_SECONDS[status] ?? 0);
  const remaining = ORDER.slice(idx).reduce((s, st) => s + (STAGE_SECONDS[st] ?? 0), 0) - elapsedInStage;
  return Math.max(0, Math.min(1, remaining / total));
}

/**
 * One simulator tick: advance every order whose current stage has elapsed.
 * DB-driven and idempotent (FOR UPDATE SKIP LOCKED), so it is safe to run on several instances and across restarts.
 */
export async function simulatorTick(db: DB, speed: number): Promise<number> {
  let advanced = 0;
  for (const status of ORDER) {
    const secs = (STAGE_SECONDS[status] ?? 0) / speed;
    const next = NEXT[status]!;
    advanced += await db.transaction(async (tx) => {
      const due = await tx
        .select({ id: orders.id, userId: orders.userId })
        .from(orders)
        .where(and(eq(orders.status, status), lt(orders.statusChangedAt, sql`now() - make_interval(secs => ${secs})`)))
        .limit(200)
        .for("update", { skipLocked: true });
      if (!due.length) return 0;
      const ids = due.map((d) => d.id);
      await tx.update(orders).set({ status: next, statusChangedAt: new Date() }).where(inArray(orders.id, ids));
      await tx.insert(orderEvents).values(ids.map((id) => ({ orderId: id, status: next })));
      for (const d of due) {
        await tx.execute(sql`select pg_notify('order_events', ${JSON.stringify({ order_id: d.id, user_id: d.userId, status: next, at: new Date().toISOString() })})`);
      }
      return due.length;
    });
  }
  return advanced;
}

export function startSimulator(db: DB, speed: number, onError: (e: unknown) => void, intervalMs = 2000): () => void {
  let running = false;
  const t = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await simulatorTick(db, speed);
    } catch (e) {
      onError(e);
    } finally {
      running = false;
    }
  }, intervalMs);
  t.unref?.();
  return () => clearInterval(t);
}
