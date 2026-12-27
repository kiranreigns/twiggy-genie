import { EventEmitter } from "node:events";
import { createDb, type DB } from "@twiggy/db";
import { Catalogue, CommerceService, OAuthService, UserService } from "@twiggy/domain";
import type { Config } from "./config";

export type OrderEventMsg = { order_id: string; user_id: string; status: string; at: string };

export type AppContext = {
  config: Config;
  db: DB;
  sql: ReturnType<typeof createDb>["client"];
  catalogue: Catalogue;
  users: UserService;
  oauth: OAuthService;
  commerce: CommerceService;
  /** Local fan-out of order events received via Postgres LISTEN (works across instances). */
  orderEvents: EventEmitter;
  close: () => Promise<void>;
};

export async function createContext(config: Config): Promise<AppContext> {
  const { db, client } = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX });
  const catalogue = new Catalogue(db, { enforceOpenHours: config.ENFORCE_OPEN_HOURS });
  await catalogue.load();
  const users = new UserService(db);
  const commerce = new CommerceService(db, catalogue, users, {
    deliveryFee: config.DELIVERY_FEE,
    previewTtlMs: config.PREVIEW_TTL_SECONDS * 1000,
    maxQtyPerLine: 20,
    simSpeed: config.SIM_SPEED,
  });
  const orderEvents = new EventEmitter();
  orderEvents.setMaxListeners(0);
  const listener = await client.listen("order_events", (payload) => {
    try {
      const msg = JSON.parse(payload) as OrderEventMsg;
      orderEvents.emit(`user:${msg.user_id}`, msg);
    } catch {
      /* ignore malformed */
    }
  });
  const refresh = setInterval(() => void catalogue.refreshIfStale().catch(() => {}), 30_000);
  refresh.unref();
  return {
    config, db, sql: client, catalogue, users, oauth: new OAuthService(db), commerce, orderEvents,
    close: async () => {
      clearInterval(refresh);
      await listener.unlisten();
      await client.end({ timeout: 5 });
    },
  };
}
