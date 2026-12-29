import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "@twiggy/db";
import { tables } from "@twiggy/db";
import {
  DomainError, HIGH_VALUE_THRESHOLD, type CartView, type Diet, type OrderStatus, type OrderView, type PreviewOrderOutput,
  type CartPlate, MAX_RESTAURANTS_PER_CART,
  type ReorderResult, type Stated, type SwapOptions,
} from "@twiggy/contracts";
import { baseName, type Catalogue, Viewer } from "./catalogue";
import { similarity } from "./fuzzy";
import { etaMinutes, haversineKm } from "./geo";
import { effectiveAllergens, stricterDiet, unsafeReasons } from "./policy";
import { simulatedRemainingFraction } from "./simulator";
import type { UserService } from "./users";

const { carts, cartItems, orderPreviews, orders, orderItems, orderEvents } = tables;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export type CommerceConfig = {
  deliveryFee: number;
  previewTtlMs: number;
  maxQtyPerLine: number;
  simSpeed: number;
};

const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

export class CommerceService {
  constructor(private db: DB, private catalogue: Catalogue, private users: UserService, private cfg: CommerceConfig) {}

  // ---------------- viewer ----------------
  /** Who is asking: the saved profile, tightened by anything they said in chat. Every safety check reads its rules from here. */
  async viewer(userId: string, said: Stated = {}): Promise<Viewer & { budget: number }> {
    const u = await this.users.get(userId);
    const a = await this.users.defaultAddress(userId);
    if (!a) throw new DomainError("NO_ADDRESS", "Add a delivery address to your profile first");
    return {
      diet: stricterDiet(u.diet as Diet, said.diet), allergens: effectiveAllergens(u.allergens, said.avoid_allergens),
      location: { lat: a.lat, lng: a.lng, city: a.city }, budget: u.defaultBudget,
    };
  }

  // ---------------- cart ----------------
  private async lockCart(tx: Tx, userId: string) {
    await tx.insert(carts).values({ userId }).onConflictDoNothing();
    const [c] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
    return c!;
  }

  private async cartLines(tx: Tx | DB, userId: string) {
    return tx.select().from(cartItems).where(eq(cartItems.userId, userId)).orderBy(asc(cartItems.addedAt));
  }

  private restaurantOf = (l: { dishId: string }) => this.catalogue.dish(l.dishId)!.restaurantId;

  /** The main order plus any others waiting. If the main one is empty, the oldest waiting order takes its place. */
  private buildCartView(active: string | null, lines: { dishId: string; quantity: number }[], v: Viewer): CartView {
    const ids = [...new Set(lines.map(this.restaurantOf))];
    const main = active && ids.includes(active) ? active : (ids[0] ?? null);
    const plate = (id: string | null) => this.buildPlate(id, lines.filter((l) => this.restaurantOf(l) === id), v);
    return { ...plate(main), other_orders: ids.filter((id) => id !== main).map(plate) };
  }

  /** Points the cart at its main restaurant after any change, and bumps its version. */
  private async touchCart(tx: Tx, userId: string, wanted: string | null, lines: { dishId: string }[]): Promise<string | null> {
    const ids = lines.map(this.restaurantOf);
    const restaurantId = wanted && ids.includes(wanted) ? wanted : (ids[0] ?? null);
    await tx.update(carts).set({ restaurantId, version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.userId, userId));
    return restaurantId;
  }

  private buildPlate(restaurantId: string | null, lines: { dishId: string; quantity: number }[], v: Viewer): CartPlate {
    const r = restaurantId ? this.catalogue.restaurant(restaurantId) : undefined;
    const items = lines.map((l) => {
      const d = this.catalogue.dish(l.dishId)!;
      return {
        dish_id: d.id, name: d.name, quantity: l.quantity, unit_price: d.price, line_total: d.price * l.quantity,
        veg_type: d.vegType, spice_level: d.spiceLevel, allergens: d.allergens,
      };
    });
    const subtotal = items.reduce((s, i) => s + i.line_total, 0);
    const fee = items.length ? this.cfg.deliveryFee : 0;
    let eta: number | null = null;
    if (r && items.length) {
      const prep = Math.max(...lines.map((l) => this.catalogue.dish(l.dishId)!.prepMinutes));
      eta = etaMinutes(prep, haversineKm(v.location, r));
    }
    return {
      restaurant: r && items.length ? { id: r.id, name: r.name, is_open: this.catalogue.isOpenNow(r) } : null,
      items,
      item_count: items.reduce((s, i) => s + i.quantity, 0),
      subtotal,
      delivery_fee: fee,
      total: subtotal + fee,
      eta_min: eta,
    };
  }

  async viewCart(userId: string): Promise<CartView> {
    const v = await this.viewer(userId);
    const [c] = await this.db.select().from(carts).where(eq(carts.userId, userId));
    const lines = await this.cartLines(this.db, userId);
    return this.buildCartView(c?.restaurantId ?? null, lines, v);
  }

  /** The dish, if this user may order it right now; otherwise throws the reason. Every path into the cart goes through here. */
  private addable(v: Viewer, dishId: string) {
    const dish = this.catalogue.dish(dishId);
    if (!dish) throw new DomainError("NOT_FOUND", `Dish ${dishId} not found`);
    const r = this.catalogue.restaurant(dish.restaurantId)!;
    if (r.city !== v.location.city) {
      throw new DomainError("NOT_FOUND", `${r.name} does not deliver to ${v.location.city}`);
    }
    if (!this.catalogue.isOpenNow(r)) {
      throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders right now`);
    }
    const reasons = unsafeReasons(v.diet, v.allergens, { veg_type: dish.vegType, jain_friendly: dish.jainFriendly, allergens: dish.allergens });
    if (reasons.length) {
      const allergen = reasons.some((x) => x.startsWith("contains"));
      throw new DomainError(allergen ? "ALLERGEN_CONFLICT" : "DIET_VIOLATION", `Cannot add ${dish.name}: ${reasons.join("; ")}`, {
        dish_id: dish.id, reasons,
      });
    }
    return dish;
  }

  /**
   * GUARDRAIL: diet + allergen + open checks happen here, in code, against the profile loaded from the DB.
   * No caller (LLM, MCP client, REST) can bypass them.
   */
  async addToCart(
    userId: string,
    input: { dish_id: string; quantity?: number; replace_cart?: boolean; separate_order?: boolean } & Stated,
  ): Promise<CartView> {
    const qty = input.quantity ?? 1;
    const v = await this.viewer(userId, input);
    const dish = this.addable(v, input.dish_id);
    const r = this.catalogue.restaurant(dish.restaurantId)!;

    return this.db.transaction(async (tx) => {
      const cart = await this.lockCart(tx, userId);
      const lines = await this.cartLines(tx, userId);
      const plates = new Set(lines.map(this.restaurantOf));
      if (plates.size && cart.restaurantId && !plates.has(dish.restaurantId)) {
        if (input.separate_order && !input.replace_cart) {
          if (plates.size >= MAX_RESTAURANTS_PER_CART) {
            throw new DomainError("CART_RESTAURANT_MISMATCH", `NOT added: ${dish.name} from ${r.name}. The cart already holds orders from ${plates.size} restaurants, which is the most at one time. Place or remove one first.`);
          }
        } else if (!input.replace_cart) {
          const curName = this.catalogue.restaurant(cart.restaurantId)?.name ?? cart.restaurantId;
          const base = baseName(dish.name);
          const same = this.catalogue
            .menu(v, cart.restaurantId)
            .dishes.filter((d) => baseName(d.name) === base)
            .sort((a, b) => b.rating - a.rating)
            .slice(0, 3);
          throw new DomainError(
            "CART_RESTAURANT_MISMATCH",
            `NOT added: ${dish.name} from ${r.name}. One order can only come from one restaurant, and the cart keeps its items from ${curName}. ` +
              (same.length
                ? `${curName} sells it too: ${same.map((d) => `${d.name} [${d.id}, ₹${d.price}]`).join(", ")}. Add that one instead.`
                : `${curName} doesn't sell ${base}, so these can't be in one order.`) +
              " separate_order=true keeps the cart and holds this as a second order with its own bill. replace_cart=true empties the cart first; use it only if the user chose to drop those items.",
            { dish_id: dish.id, dish: dish.name, restaurant: r.name, cart_restaurant: curName, same_dish_here: same.map((d) => d.id) },
          );
        }
        if (input.replace_cart) {
          await tx.delete(cartItems).where(eq(cartItems.userId, userId));
          lines.length = 0;
        }
      }
      const existing = lines.find((l) => l.dishId === dish.id);
      const newQty = Math.min(this.cfg.maxQtyPerLine, (existing?.quantity ?? 0) + qty);
      await tx
        .insert(cartItems)
        .values({ userId, dishId: dish.id, quantity: newQty })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity: newQty } });
      const after = await this.cartLines(tx, userId);
      return this.buildCartView(await this.touchCart(tx, userId, lines.length ? cart.restaurantId : dish.restaurantId, after), after, v);
    });
  }

  async updateCartItem(userId: string, input: { dish_id: string; quantity: number }): Promise<CartView> {
    const v = await this.viewer(userId);
    return this.db.transaction(async (tx) => {
      const cart = await this.lockCart(tx, userId);
      const lines = await this.cartLines(tx, userId);
      if (!lines.some((l) => l.dishId === input.dish_id)) throw new DomainError("NOT_FOUND", `${input.dish_id} is not in the cart`);
      if (input.quantity === 0) {
        await tx.delete(cartItems).where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, input.dish_id)));
      } else {
        await tx
          .update(cartItems)
          .set({ quantity: Math.min(this.cfg.maxQtyPerLine, input.quantity) })
          .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, input.dish_id)));
      }
      const after = await this.cartLines(tx, userId);
      return this.buildCartView(await this.touchCart(tx, userId, cart.restaurantId, after), after, v);
    });
  }

  /** Rewrites the cart as exactly these lines, in this order. The caller holds the cart lock and has checked every dish. */
  private async writeLines(tx: Tx, userId: string, lines: { dishId: string; quantity: number }[], v: Viewer, active: string | null = null): Promise<CartView> {
    const merged = new Map<string, number>();
    for (const l of lines) merged.set(l.dishId, Math.min(this.cfg.maxQtyPerLine, (merged.get(l.dishId) ?? 0) + l.quantity));
    const out = [...merged].map(([dishId, quantity]) => ({ dishId, quantity }));
    if (new Set(out.map(this.restaurantOf)).size > MAX_RESTAURANTS_PER_CART) {
      throw new DomainError("CART_RESTAURANT_MISMATCH", `A cart can hold orders from at most ${MAX_RESTAURANTS_PER_CART} restaurants`);
    }
    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    const now = Date.now();
    if (out.length) await tx.insert(cartItems).values(out.map((l, i) => ({ userId, ...l, addedAt: new Date(now - out.length + i) })));
    return this.buildCartView(await this.touchCart(tx, userId, active, out), out, v);
  }

  async setCart(userId: string, items: { dish_id: string; quantity: number }[], said: Stated = {}): Promise<CartView> {
    const v = await this.viewer(userId, said);
    for (const i of items) this.addable(v, i.dish_id);
    return this.db.transaction(async (tx) => {
      await this.lockCart(tx, userId);
      return this.writeLines(tx, userId, items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity })), v);
    });
  }

  /** Safe dishes from the same restaurant that are milder, cheaper or quicker than one in the cart, most alike first. */
  async swapOptions(userId: string, dishId: string, said: Stated = {}): Promise<SwapOptions> {
    const v = await this.viewer(userId, said);
    const lines = await this.cartLines(this.db, userId);
    const from = lines.some((l) => l.dishId === dishId) ? this.catalogue.dish(dishId) : undefined;
    if (!from) throw new DomainError("NOT_FOUND", `${dishId} is not in the cart`);
    const alike = (name: string) => (baseName(name) === baseName(from.name) ? 1 : 0) + similarity(baseName(name), baseName(from.name));
    const pool = this.catalogue
      .menu(v, from.restaurantId)
      .dishes.filter((d) => !lines.some((l) => l.dishId === d.id))
      .map((d) => ({ dish_id: d.id, name: d.name, veg_type: d.veg_type, spice_level: d.spice_level, price: d.price, prep_minutes: d.prep_minutes, rating: d.rating }))
      .sort((a, b) => alike(b.name) - alike(a.name) || b.rating - a.rating);
    return {
      milder: pool.filter((d) => d.spice_level < from.spiceLevel).slice(0, 4),
      cheaper: pool.filter((d) => d.price < from.price).slice(0, 4),
      faster: pool.filter((d) => d.prep_minutes < from.prepMinutes).slice(0, 4),
    };
  }

  /** Trades one cart line for another dish from the same restaurant, keeping its place and quantity. */
  async swapItem(userId: string, fromId: string, toId: string, said: Stated = {}): Promise<CartView> {
    const v = await this.viewer(userId, said);
    this.addable(v, toId);
    return this.db.transaction(async (tx) => {
      const cart = await this.lockCart(tx, userId);
      const lines = await this.cartLines(tx, userId);
      if (!lines.some((l) => l.dishId === fromId)) throw new DomainError("NOT_FOUND", `${fromId} is not in the cart`);
      if (this.catalogue.dish(fromId)!.restaurantId !== this.catalogue.dish(toId)!.restaurantId) {
        throw new DomainError("CART_RESTAURANT_MISMATCH", "A swap has to come from the same restaurant");
      }
      return this.writeLines(tx, userId, lines.map((l) => ({ dishId: l.dishId === fromId ? toId : l.dishId, quantity: l.quantity })), v, cart.restaurantId);
    });
  }

  /**
   * Puts a past order back in the cart. Prices, opening hours, diet and allergies are checked as of now; dishes that no longer
   * pass are left out and reported. If none pass, the cart is left as it was. Nothing is ordered.
   */
  async reorder(userId: string, orderId: string, said: Stated = {}): Promise<ReorderResult> {
    const v = await this.viewer(userId, said);
    const past = await this.getOrder(userId, orderId);
    const keep: { dishId: string; quantity: number }[] = [];
    const skipped: ReorderResult["skipped"] = [];
    const price_changes: ReorderResult["price_changes"] = [];
    let first: DomainError | undefined;
    for (const i of past.items) {
      try {
        const d = this.addable(v, i.dish_id);
        keep.push({ dishId: d.id, quantity: i.quantity });
        if (d.price !== i.unit_price) price_changes.push({ name: d.name, was: i.unit_price, now: d.price });
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        first ??= e;
        skipped.push({ name: i.name, reason: (e.details?.reasons as string[] | undefined)?.join("; ") ?? e.message });
      }
    }
    if (!keep.length) throw first ?? new DomainError("CART_EMPTY", "That order has no dishes");
    const cart = await this.db.transaction(async (tx) => {
      await this.lockCart(tx, userId);
      return this.writeLines(tx, userId, keep, v);
    });
    return { cart, skipped, price_changes };
  }

  /** Empties the whole cart, or only the order from one restaurant. */
  async clearCart(userId: string, restaurantId?: string): Promise<CartView> {
    const v = await this.viewer(userId);
    return this.db.transaction(async (tx) => {
      const cart = await this.lockCart(tx, userId);
      const lines = await this.cartLines(tx, userId);
      const drop = lines.filter((l) => !restaurantId || this.restaurantOf(l) === restaurantId);
      if (drop.length) await tx.delete(cartItems).where(and(eq(cartItems.userId, userId), inArray(cartItems.dishId, drop.map((l) => l.dishId))));
      const after = lines.filter((l) => !drop.includes(l));
      return this.buildCartView(await this.touchCart(tx, userId, cart.restaurantId, after), after, v);
    });
  }

  private cartHash(restaurantId: string | null, lines: { dishId: string; quantity: number }[]): string {
    const canon = [...lines]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((l) => `${l.dishId}:${l.quantity}:${this.catalogue.dish(l.dishId)?.price}`)
      .join("|");
    return createHash("sha256").update(`${restaurantId}|${canon}`).digest("hex");
  }

  // ---------------- preview / place ----------------
  /** Every dish must suit this user as of now. Rules can change after a dish is added: a new profile, or "no dairy" said in chat. */
  private assertSuits(v: Viewer, lines: { dishId: string }[]) {
    const unsafe = lines.flatMap((l) => {
      const d = this.catalogue.dish(l.dishId)!;
      const reasons = unsafeReasons(v.diet, v.allergens, { veg_type: d.vegType, jain_friendly: d.jainFriendly, allergens: d.allergens });
      return reasons.length ? [{ dish_id: d.id, name: d.name, reasons }] : [];
    });
    if (!unsafe.length) return;
    const allergen = unsafe.some((u) => u.reasons.some((x) => x.startsWith("contains")));
    throw new DomainError(allergen ? "ALLERGEN_CONFLICT" : "DIET_VIOLATION",
      `Already in the cart but not safe for this user: ${unsafe.map((u) => `${u.name} [${u.dish_id}] (${u.reasons.join("; ")})`).join(", ")}. Tell the user, remove it (quantity 0), and offer a safe alternative before billing.`, { unsafe });
  }

  async previewOrder(userId: string, restaurantId?: string, said: Stated = {}): Promise<PreviewOrderOutput> {
    const v = await this.viewer(userId, said);
    const address = (await this.users.defaultAddress(userId))!;
    const [c] = await this.db.select().from(carts).where(eq(carts.userId, userId));
    const target = restaurantId ?? c?.restaurantId;
    const lines = (await this.cartLines(this.db, userId)).filter((l) => this.restaurantOf(l) === target);
    if (!target || !lines.length) throw new DomainError("CART_EMPTY", restaurantId ? "Nothing in the cart is from that restaurant" : "The cart is empty");
    const r = this.catalogue.restaurant(target)!;
    if (!this.catalogue.isOpenNow(r)) throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders right now`);
    this.assertSuits(v, lines);
    const view = this.buildPlate(r.id, lines, v);
    const id = `cnf_${randomBytes(16).toString("hex")}`;
    const expiresAt = new Date(Date.now() + this.cfg.previewTtlMs);
    const deliverTo = { label: address.label, line: address.line, city: address.city };
    await this.db.insert(orderPreviews).values({
      id, userId, cartHash: this.cartHash(r.id, lines), restaurantId: r.id, addressId: address.id,
      subtotal: view.subtotal, deliveryFee: view.delivery_fee, total: view.total, etaMin: view.eta_min ?? 0,
      needsHighValueAck: view.total > HIGH_VALUE_THRESHOLD, snapshot: { items: view.items, deliver_to: deliverTo }, expiresAt,
    });
    return {
      confirmation_id: id, expires_at: expiresAt.toISOString(), restaurant: { id: r.id, name: r.name }, items: view.items,
      subtotal: view.subtotal, delivery_fee: view.delivery_fee, total: view.total, eta_min: view.eta_min ?? 0, deliver_to: deliverTo,
      requires_high_value_ack: view.total > HIGH_VALUE_THRESHOLD, over_budget: view.total > v.budget,
    };
  }

  /**
   * GUARDRAIL: an order can only be created from a valid, unexpired, unused preview that belongs to this user
   * and still matches the cart byte-for-byte. Above ₹2,000 an explicit high-value acknowledgement is required.
   * The delivery address comes from the preview (the user's saved address) — there is no address input.
   */
  async placeOrder(userId: string, input: { confirmation_id: string; high_value_ack?: boolean; idempotency_key?: string }): Promise<OrderView> {
    if (input.idempotency_key) {
      const [dup] = await this.db.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, userId), eq(orders.idempotencyKey, input.idempotency_key)));
      if (dup) return this.getOrder(userId, dup.id);
    }
    const v = await this.viewer(userId);
    const orderId = await this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(orderPreviews).where(eq(orderPreviews.id, input.confirmation_id)).for("update");
      if (!p || p.userId !== userId) throw new DomainError("INVALID_CONFIRMATION", "Unknown confirmation id. Call preview_order and get the user's explicit yes first.");
      if (p.usedAt) throw new DomainError("CONFIRMATION_USED", "This confirmation id was already used. Preview the order again.");
      if (p.expiresAt.getTime() < Date.now()) throw new DomainError("CONFIRMATION_EXPIRED", "This confirmation expired. Call preview_order again and re-confirm with the user.");
      await this.lockCart(tx, userId);
      const [c] = await tx.select().from(carts).where(eq(carts.userId, userId));
      // Only this restaurant's part of the cart matters: another order waiting beside it neither blocks nor joins this one.
      const all = await this.cartLines(tx, userId);
      const lines = all.filter((l) => this.restaurantOf(l) === p.restaurantId);
      if (!lines.length || this.cartHash(p.restaurantId, lines) !== p.cartHash) {
        throw new DomainError("CART_CHANGED", "The cart changed after the preview. Call preview_order again and re-confirm with the user.");
      }
      this.assertSuits(v, lines); // the profile may have changed while the bill was open
      const r = this.catalogue.restaurant(p.restaurantId)!;
      if (!this.catalogue.isOpenNow(r)) throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders right now`);
      if (p.needsHighValueAck && input.high_value_ack !== true) {
        throw new DomainError("HIGH_VALUE_ACK_REQUIRED", `The total ₹${p.total} is above ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm the amount again, then pass high_value_ack=true.`);
      }
      const id = `ORD-${randomBytes(5).toString("hex").toUpperCase()}`;
      const snap = p.snapshot as { items: PreviewOrderOutput["items"]; deliver_to: PreviewOrderOutput["deliver_to"] };
      await tx.insert(orders).values({
        id, userId, restaurantId: p.restaurantId, previewId: p.id, status: "PLACED", subtotal: p.subtotal, deliveryFee: p.deliveryFee,
        total: p.total, etaMin: p.etaMin, addressSnapshot: snap.deliver_to, idempotencyKey: input.idempotency_key ?? null,
      });
      await tx.insert(orderItems).values(
        snap.items.map((i) => ({
          orderId: id, dishId: i.dish_id, name: i.name, quantity: i.quantity, unitPrice: i.unit_price, vegType: i.veg_type,
          spiceLevel: i.spice_level, allergens: i.allergens,
        })),
      );
      await tx.insert(orderEvents).values({ orderId: id, status: "PLACED" });
      await tx.update(orderPreviews).set({ usedAt: new Date() }).where(eq(orderPreviews.id, p.id));
      await tx.delete(cartItems).where(and(eq(cartItems.userId, userId), inArray(cartItems.dishId, lines.map((l) => l.dishId))));
      await this.touchCart(tx, userId, c?.restaurantId ?? null, all.filter((l) => !lines.includes(l)));
      await notifyOrder(tx, { order_id: id, user_id: userId, status: "PLACED" });
      return id;
    });
    return this.getOrder(userId, orderId);
  }

  // ---------------- orders ----------------
  async getOrder(userId: string, orderId: string): Promise<OrderView> {
    const [o] = await this.db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
    if (!o) throw new DomainError("NOT_FOUND", `Order ${orderId} not found`);
    const items = await this.db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
    const events = await this.db.select().from(orderEvents).where(eq(orderEvents.orderId, o.id)).orderBy(asc(orderEvents.at));
    const r = this.catalogue.restaurant(o.restaurantId);
    const frac = simulatedRemainingFraction(o.status, o.statusChangedAt, this.cfg.simSpeed);
    return {
      order_id: o.id,
      status: o.status,
      restaurant: { id: o.restaurantId, name: r?.name ?? o.restaurantId },
      items: items.map((i) => ({
        dish_id: i.dishId, name: i.name, quantity: i.quantity, unit_price: i.unitPrice, line_total: i.unitPrice * i.quantity,
        veg_type: i.vegType, spice_level: i.spiceLevel, allergens: i.allergens,
      })),
      subtotal: o.subtotal,
      delivery_fee: o.deliveryFee,
      total: o.total,
      deliver_to: o.addressSnapshot as OrderView["deliver_to"],
      placed_at: o.placedAt.toISOString(),
      eta_min: o.etaMin,
      eta_remaining_min: Math.round(o.etaMin * frac),
      timeline: events.map((e) => ({ status: e.status as OrderStatus, at: e.at.toISOString() })),
      can_cancel: CANCELLABLE.includes(o.status),
    };
  }

  async trackOrder(userId: string, orderId?: string): Promise<OrderView> {
    if (orderId) return this.getOrder(userId, orderId);
    const [o] = await this.db.select({ id: orders.id }).from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(1);
    if (!o) throw new DomainError("NOT_FOUND", "No orders yet");
    return this.getOrder(userId, o.id);
  }

  async cancelOrder(userId: string, orderId: string, reason?: string): Promise<OrderView> {
    await this.db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId))).for("update");
      if (!o) throw new DomainError("NOT_FOUND", `Order ${orderId} not found`);
      if (!CANCELLABLE.includes(o.status)) {
        throw new DomainError("CANNOT_CANCEL", `Order is ${o.status}; it can only be cancelled while PLACED or ACCEPTED`);
      }
      await tx.update(orders).set({ status: "CANCELLED", cancelReason: reason ?? null, statusChangedAt: new Date() }).where(eq(orders.id, orderId));
      await tx.insert(orderEvents).values({ orderId, status: "CANCELLED" });
      await notifyOrder(tx, { order_id: orderId, user_id: userId, status: "CANCELLED" });
    });
    return this.getOrder(userId, orderId);
  }

  async orderHistory(userId: string, limit = 5) {
    const rows = await this.db.select({ id: orders.id }).from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit);
    const list = await Promise.all(rows.map((r) => this.getOrder(userId, r.id)));
    const fav = await this.db.execute<{ restaurant_id: string; dish_id: string; dish_name: string; times_ordered: number }>(sql`
      select o.restaurant_id, i.dish_id, i.name as dish_name, count(*)::int as times_ordered
      from ${orderItems} i join ${orders} o on o.id = i.order_id
      where o.user_id = ${userId} and o.status <> 'CANCELLED'
      group by o.restaurant_id, i.dish_id, i.name
      order by times_ordered desc, max(o.placed_at) desc limit 5`);
    return {
      orders: list,
      favourites: [...fav].map((f) => ({ ...f, restaurant_name: this.catalogue.restaurant(f.restaurant_id)?.name ?? f.restaurant_id })),
    };
  }
}

export async function notifyOrder(tx: Tx | DB, payload: { order_id: string; user_id: string; status: string }) {
  // Delivered on commit to every server instance LISTENing on this channel.
  await tx.execute(sql`select pg_notify('order_events', ${JSON.stringify({ ...payload, at: new Date().toISOString() })})`);
}
