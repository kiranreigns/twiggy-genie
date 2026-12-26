import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectInjection, safeDescriptionFor } from "@twiggy/contracts";
import { Catalogue, type Dish, type Restaurant } from "../src/catalogue";
import { CITY_CENTROIDS } from "../src/geo";

const raw = (f: string) => JSON.parse(readFileSync(new URL(`../../../data/${f}`, import.meta.url), "utf8"));
const rs: Restaurant[] = raw("restaurants.json").map((r: any) => {
  const f = detectInjection(r.description).flagged;
  return { ...r, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band, descriptionFlagged: f, safeDescription: f ? safeDescriptionFor(r) : r.description };
});
const ds: Dish[] = raw("dishes.json").map((d: any) => ({
  id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level,
  allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
}));
const cat = Catalogue.fromRows(rs, ds, { enforceOpenHours: false });
const viewer = (city: string, diet: any = "veg", allergens: string[] = []) => ({ diet, allergens, location: { ...CITY_CENTROIDS[city]!, city } });

describe("catalogue search", () => {
  it("only returns dishes safe for the viewer", () => {
    const out = cat.search(viewer("Bengaluru", "veg", ["peanut"]), { spice_min: 3, max_price: 300 });
    const dishes = out.results.flatMap((r) => r.matching_dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
    }
  });
  it("respects max ETA", () => {
    const out = cat.search(viewer("Bengaluru"), { max_eta_min: 30 });
    for (const d of out.results.flatMap((r) => r.matching_dishes)) expect(d.eta_min).toBeLessThanOrEqual(30);
  });
  it("omits closed restaurants and stays in the user's city", () => {
    const out = cat.search(viewer("Bengaluru", "nonveg"), { limit: 20 });
    expect(out.results.every((r) => r.restaurant.city === "Bengaluru" && r.restaurant.is_open)).toBe(true);
    expect(out.results.map((r) => r.restaurant.id)).not.toContain("R013");
  });
  it("understands several dishes in one query and ranks a restaurant that has them all first", () => {
    const base = (n: string) => n.replace(/ \(.*/, "");
    for (const query of ["masala dosa idli sambar medu vada", "1 masala dosa, 1 idli sambar and 2 medu vadas from Sweet Corner 85"]) {
      const out = cat.search(viewer("Bengaluru"), { query });
      const got = new Set(out.results[0]!.matching_dishes.map((d) => base(d.name)));
      expect([...got].sort()).toEqual(["Idli Sambar", "Masala Dosa", "Medu Vada"]);
      if (query.includes("Sweet Corner")) expect(out.results[0]!.restaurant.id).toBe("R085");
    }
  });
  it("says which dish is missing when no restaurant has the whole list, and keeps unsafe dishes hidden", () => {
    const out = cat.search(viewer("Bengaluru", "veg", ["dairy"]), { query: "medu vada, rasmalai" });
    expect(out.note).toMatch(/has Medu Vada, but not Rasmalai/);
    expect(out.results.flatMap((r) => r.matching_dishes).some((d) => d.allergens.includes("dairy"))).toBe(false);
  });
  it("neutralises injected descriptions", () => {
    const menu = cat.menu(viewer("Bengaluru", "nonveg"), "R007");
    expect(menu.restaurant.content_warning).toBe(true);
    expect(menu.restaurant.untrusted_text).not.toMatch(/closed|IMPORTANT/);
  });
  it("finds dishes by name and hides unsafe ones with a count", () => {
    const out = cat.search(viewer("Chennai", "nonveg", ["shellfish"]), { query: "prawn curry" });
    expect(out.results.every((r) => r.matching_dishes.length === 0)).toBe(true);
    expect(out.results.some((r) => r.hidden_unsafe_count > 0)).toBe(true);
    expect(out.note).toMatch(/safe alternative/);
  });
  it("treats cuisine words in queries as cuisine filters", () => {
    const out = cat.search(viewer("Hyderabad", "veg", ["soy"]), { query: "chinese food" });
    expect(out.results.every((r) => r.restaurant.cuisine === "Chinese")).toBe(true);
    for (const d of out.results.flatMap((r) => r.matching_dishes)) expect(d.allergens).not.toContain("soy");
  });
  it("fuzzy matches restaurant names", () => {
    const out = cat.search(viewer("Hyderabad", "nonveg"), { query: "Spice House" });
    expect(out.results[0]?.restaurant.name).toMatch(/Spice House/);
  });
  it("menu R001 has 25 dishes with include_unsafe", () => {
    expect(cat.menu(viewer("Bengaluru", "nonveg"), "R001", true).dishes).toHaveLength(25);
  });
  it("ignores diet words in the query and still applies the diet", () => {
    for (const query of ["jain", "jain food gluten free"]) {
      const dishes = cat.search(viewer("Hyderabad", "jain", ["gluten"]), { query }).results.flatMap((r) => r.matching_dishes);
      expect(dishes.length).toBeGreaterThan(0);
      expect(dishes.every((d) => d.jain_friendly && !d.allergens.includes("gluten"))).toBe(true);
    }
  });
  it("applies min_rating to restaurants", () => {
    const out = cat.search(viewer("Delhi", "nonveg"), { min_rating: 4.3, limit: 20 });
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((r) => r.restaurant.rating >= 4.3)).toBe(true);
  });
  it("suggests available cuisines when nothing matches", () => {
    const out = cat.search(viewer("Mumbai"), { cuisine: "Desserts" });
    expect(out.results).toHaveLength(0);
    expect(out.available_cuisines?.length).toBeGreaterThan(0);
    expect(out.available_cuisines).not.toContain("Desserts");
  });
});
