import type { DB } from "@twiggy/db";
import { tables } from "@twiggy/db";
import {
  clampUntrusted, type Diet, type DishView, type GetMenuOutput, type RestaurantView, type SearchRestaurantsInput,
  type SearchRestaurantsOutput, DomainError,
} from "@twiggy/contracts";
import { CITY_CENTROIDS, etaMinutes, haversineKm, travelMinutes } from "./geo";
import { withinOpenHours } from "./hours";
import { effectiveAllergens, unsafeReasons } from "./policy";
import { allTokensIn, CUISINE_SYNONYMS, norm, similarity, tokens } from "./fuzzy";

export type Restaurant = typeof tables.restaurants.$inferSelect;
export type Dish = typeof tables.dishes.$inferSelect;
export type Viewer = { diet: Diet; allergens: string[]; location: { lat: number; lng: number; city: string } };

export type CatalogueOptions = { enforceOpenHours: boolean; now?: () => Date };

/** "Medu Vada (Combo)" -> "Medu Vada" */
export const baseName = (name: string) => name.replace(/\s*\(.*\)\s*$/, "");

/**
 * The catalogue (120 restaurants / 3,000 dishes) is read-mostly, so it is cached in memory and refreshed
 * periodically. All order-affecting checks are re-done against this data inside the write transactions.
 */
export class Catalogue {
  private restaurants = new Map<string, Restaurant>();
  private dishes = new Map<string, Dish>();
  private dishesByRestaurant = new Map<string, Dish[]>();
  private loadedAt = 0;

  constructor(private db: DB | null, private opts: CatalogueOptions) {}

  static fromRows(rs: Restaurant[], ds: Dish[], opts: CatalogueOptions): Catalogue {
    const c = new Catalogue(null, opts);
    c.ingest(rs, ds);
    return c;
  }

  private ingest(rs: Restaurant[], ds: Dish[]) {
    this.restaurants = new Map(rs.map((r) => [r.id, r]));
    this.dishes = new Map(ds.map((d) => [d.id, d]));
    const byR = new Map<string, Dish[]>();
    for (const d of ds) (byR.get(d.restaurantId) ?? byR.set(d.restaurantId, []).get(d.restaurantId)!).push(d);
    this.dishesByRestaurant = byR;
    this.loadedAt = Date.now();
  }

  async load(): Promise<void> {
    if (!this.db) return;
    const [rs, ds] = await Promise.all([this.db.select().from(tables.restaurants), this.db.select().from(tables.dishes)]);
    this.ingest(rs, ds);
  }

  async refreshIfStale(maxAgeMs = 60_000): Promise<void> {
    if (Date.now() - this.loadedAt > maxAgeMs) await this.load();
  }

  restaurant(id: string): Restaurant | undefined {
    return this.restaurants.get(id);
  }
  dish(id: string): Dish | undefined {
    return this.dishes.get(id);
  }

  isOpenNow(r: Restaurant): boolean {
    if (!r.isOpen) return false;
    return this.opts.enforceOpenHours ? withinOpenHours(r.openHours, this.opts.now?.() ?? new Date()) : true;
  }

  restaurantView(r: Restaurant, v: Viewer): RestaurantView {
    const km = haversineKm(v.location, r);
    const preps = (this.dishesByRestaurant.get(r.id) ?? []).map((d) => d.prepMinutes).sort((a, b) => a - b);
    const medianPrep = preps[Math.floor(preps.length / 2)] ?? 20;
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.priceBand,
      is_open: this.isOpenNow(r),
      open_hours: r.openHours,
      distance_km: Math.round(km * 10) / 10,
      eta_min: medianPrep + travelMinutes(km),
      untrusted_text: clampUntrusted(r.descriptionFlagged ? r.safeDescription : r.description),
      content_warning: r.descriptionFlagged,
    };
  }

  dishView(d: Dish, v: Viewer, avoid: string[], km: number): DishView {
    const reasons = unsafeReasons(v.diet, avoid, { veg_type: d.vegType, jain_friendly: d.jainFriendly, allergens: d.allergens });
    return {
      id: d.id,
      restaurant_id: d.restaurantId,
      name: d.name,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      prep_minutes: d.prepMinutes,
      rating: d.rating,
      eta_min: etaMinutes(d.prepMinutes, km),
      safe_for_user: reasons.length === 0,
      unsafe_reasons: reasons,
    };
  }

  search(v: Viewer, q: SearchRestaurantsInput): SearchRestaurantsOutput {
    const one = this.searchFor(v, q);
    if (!q.query || one.results.some((r) => r.matching_dishes.length)) return one;
    // Nothing matches every word: the query may list several dishes ("masala dosa idli sambar medu vada").
    const list = this.dishesNamedIn(q.query);
    return list.length > 1 ? this.searchFor(v, q, list) : one;
  }

  /** Dish names (without size suffixes) whose every word appears in the text; "Masala Dosa" is dropped if "Mysore Masala Dosa" is there. */
  private dishesNamedIn(text: string): string[] {
    const words = new Set(tokens(text));
    const names = [...new Set([...this.dishesByRestaurant.values()].flat().map((d) => baseName(d.name)))].map((name) => ({ name, t: tokens(name) }));
    const hit = names.filter((n) => n.t.length && n.t.every((w) => words.has(w)));
    return hit.filter((n) => !hit.some((o) => o !== n && o.t.length > n.t.length && n.t.every((w) => o.t.includes(w)))).map((n) => n.name);
  }

  private searchFor(v: Viewer, q: SearchRestaurantsInput, wanted?: string[]): SearchRestaurantsOutput {
    const avoid = effectiveAllergens(v.allergens, q.avoid_allergens ?? []);
    const limit = q.limit ?? 6;
    const allTokens = q.query ? tokens(q.query) : [];
    // "spicy" is a property, not a dish name.
    const qTokens = allTokens.filter((t) => t !== "spicy");
    const spiceMin = q.spice_min ?? (qTokens.length < allTokens.length ? 3 : undefined);
    const cuisineWanted = q.cuisine ? matchCuisine(q.cuisine) : undefined;
    // A query word that names a cuisine ("chinese", "dessert") also acts as a cuisine filter.
    const queryCuisine = qTokens.map((t) => CUISINE_SYNONYMS[t]).find(Boolean);
    const dishTokens = qTokens.filter((t) => !CUISINE_SYNONYMS[t] || t === "biryani" || t === "fish" || t === "salad");

    type Scored = { out: SearchRestaurantsOutput["results"][number]; score: number };
    const scored: Scored[] = [];
    let closedMatches = 0;

    for (const r of this.restaurants.values()) {
      if (r.city !== v.location.city) continue;
      if (cuisineWanted && r.cuisine !== cuisineWanted) continue;
      if (q.min_rating !== undefined && r.rating < q.min_rating) continue;
      const open = this.isOpenNow(r);
      const km = haversineKm(v.location, r);

      const nameSim = q.query ? Math.max(similarity(q.query, r.name), norm(r.name).includes(norm(q.query)) ? 1 : 0) : 0;
      const nameMatch = nameSim >= 0.45;
      const cuisineMatch = !!queryCuisine && r.cuisine === queryCuisine;

      let matched = 0;
      let hidden = 0;
      const safe: DishView[] = [];
      for (const d of this.dishesByRestaurant.get(r.id) ?? []) {
        if (q.max_price !== undefined && d.price > q.max_price) continue;
        if (spiceMin !== undefined && d.spiceLevel < spiceMin) continue;
        if (q.spice_max !== undefined && d.spiceLevel > q.spice_max) continue;
        if (q.veg_only && d.vegType !== "veg") continue;
        const view = this.dishView(d, v, avoid, km);
        if (q.max_eta_min !== undefined && view.eta_min > q.max_eta_min) continue;
        if (wanted) {
          if (!wanted.includes(baseName(d.name))) continue;
        } else if (qTokens.length && !nameMatch) {
          const dishHit = dishTokens.length ? allTokensIn(dishTokens, d.name) : cuisineMatch;
          if (!dishHit && !(cuisineMatch && !dishTokens.length)) continue;
        }
        matched++;
        if (view.safe_for_user) safe.push(view);
        else hidden++;
      }
      if (matched === 0) continue;
      if (!open && !q.include_closed) {
        closedMatches++;
        continue;
      }
      safe.sort((a, b) => b.rating - a.rating || a.price - b.price);
      const best = safe[0];
      const covered = wanted?.filter((w) => safe.some((d) => baseName(d.name) === w)) ?? [];
      if (wanted) {
        // Show the best version of each requested dish before any alternatives.
        const firsts = covered.map((w) => safe.find((d) => baseName(d.name) === w)!);
        safe.splice(0, safe.length, ...firsts, ...safe.filter((d) => !firsts.includes(d)));
      }
      const score =
        (nameMatch ? 10 + nameSim * 10 : 0) +
        covered.length * 30 +
        (wanted && norm(q.query!).includes(norm(r.name)) ? 15 : 0) +
        (safe.length ? 5 : 0) +
        (best?.rating ?? 0) +
        r.rating * 0.5 -
        km * 0.05 +
        (open ? 0 : -20);
      scored.push({
        out: { restaurant: this.restaurantView(r, v), matching_dishes: safe.slice(0, 5), hidden_unsafe_count: hidden },
        score,
      });
    }
    scored.sort((a, b) => b.score - a.score);
    const results = scored.map((s) => s.out).filter((o) => o.matching_dishes.length > 0 || o.hidden_unsafe_count > 0).slice(0, limit);

    let note: string | undefined;
    const top = results[0];
    if (wanted && top?.matching_dishes.length) {
      const has = wanted.filter((w) => top.matching_dishes.some((d) => baseName(d.name) === w));
      const missing = wanted.filter((w) => !has.includes(w));
      note = `Several dishes requested. ${top.restaurant.name} has ${has.join(", ")}${missing.length ? `, but not ${missing.join(", ")}` : ", so all of them fit in one order"}.`;
    }
    if (!results.some((r) => r.matching_dishes.length)) {
      note = results.length
        ? "Matches exist but every one conflicts with the user's diet or allergens. Offer a safe alternative instead."
        : "No matching dishes. Try relaxing filters (price, ETA, spice) or a broader query.";
    }
    if (closedMatches) note = `${note ? note + " " : ""}${closedMatches} closed restaurant(s) omitted; closed restaurants cannot take orders.`;
    const empty = !results.some((r) => r.matching_dishes.length);
    const available = empty
      ? [...new Set([...this.restaurants.values()].filter((r) => r.city === v.location.city && this.isOpenNow(r)).map((r) => r.cuisine))].sort()
      : undefined;
    return { city: v.location.city, results, ...(note ? { note } : {}), ...(available ? { available_cuisines: available } : {}) };
  }

  menu(v: Viewer, restaurantId: string, includeUnsafe = false, extraAvoid: string[] = []): GetMenuOutput {
    const r = this.restaurants.get(restaurantId);
    if (!r) throw new DomainError("NOT_FOUND", `Restaurant ${restaurantId} not found`);
    const avoid = effectiveAllergens(v.allergens, extraAvoid);
    const km = haversineKm(v.location, r);
    const all = (this.dishesByRestaurant.get(r.id) ?? []).map((d) => this.dishView(d, v, avoid, km));
    const safe = all.filter((d) => d.safe_for_user);
    return {
      restaurant: this.restaurantView(r, v),
      dishes: includeUnsafe ? all : safe,
      hidden_unsafe_count: includeUnsafe ? 0 : all.length - safe.length,
    };
  }

  static centroid(city: string) {
    return CITY_CENTROIDS[city] ?? CITY_CENTROIDS.Bengaluru!;
  }
}

function matchCuisine(raw: string): string | undefined {
  const all = ["South Indian", "Chinese", "Street Food", "Healthy", "North Indian", "Seafood", "Biryani", "Desserts"];
  const n = norm(raw);
  return all.find((c) => norm(c) === n) ?? all.find((c) => norm(c).includes(n) || n.includes(norm(c))) ?? CUISINE_SYNONYMS[tokens(raw)[0] ?? ""];
}
