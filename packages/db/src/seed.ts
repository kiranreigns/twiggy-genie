/**
 * Idempotent seed: upserts the 120 restaurants and 3,000 dishes from data/*.json, keeping ids unchanged.
 * Restaurant descriptions are scanned for prompt injections at seed time.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { detectInjection, safeDescriptionFor } from "@twiggy/contracts";
import { createDb } from "./index";
import { dishes, restaurants } from "./schema";

type RawRestaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
type RawDish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};

const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL("../../../data/", import.meta.url));
const rawR: RawRestaurant[] = JSON.parse(await readFile(`${dataDir}/restaurants.json`, "utf8"));
const rawD: RawDish[] = JSON.parse(await readFile(`${dataDir}/dishes.json`, "utf8"));

const { db, client } = createDb(undefined, { max: 1 });
let flagged = 0;
await db.transaction(async (tx) => {
  for (const r of rawR) {
    const inj = detectInjection(r.description);
    if (inj.flagged) flagged++;
    const row = {
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
      descriptionFlagged: inj.flagged,
      safeDescription: inj.flagged ? safeDescriptionFor(r) : r.description,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    };
    await tx.insert(restaurants).values(row).onConflictDoUpdate({ target: restaurants.id, set: row });
  }
  for (let i = 0; i < rawD.length; i += 500) {
    const chunk = rawD.slice(i, i + 500).map((d) => ({
      id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level, allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
    }));
    await tx
      .insert(dishes)
      .values(chunk)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`, allergens: sql`excluded.allergens`,
          price: sql`excluded.price`, prepMinutes: sql`excluded.prep_minutes`, rating: sql`excluded.rating`,
        },
      });
  }
});
const [{ r, d }] = (await client`select (select count(*) from restaurants)::int r, (select count(*) from dishes)::int d`) as unknown as [{ r: number; d: number }];
console.log(`seeded restaurants=${r} dishes=${d} flagged_descriptions=${flagged}`);
await client.end();
