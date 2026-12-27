import { sql } from "drizzle-orm";
import {
  boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

// Row-level security is on for every table, with no policies. The app owns the tables, so it is unaffected. It matters on hosts such as
// Supabase, which can offer tables through a public API: without a policy, that API can read nothing.

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name").notNull(),
  diet: text("diet").notNull().$type<"veg" | "eggetarian" | "jain" | "nonveg">(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  defaultBudget: integer("default_budget").notNull().default(500),
  isEvalUser: boolean("is_eval_user").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
}).enableRLS();

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull().default("Home"),
    line: text("line").notNull(),
    city: text("city").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    isDefault: boolean("is_default").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("addresses_user_idx").on(t.userId)],
).enableRLS();

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    kind: text("kind").notNull().$type<"mcp" | "eval" | "agent" | "oauth">(),
    label: text("label"),
    grantId: uuid("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }), // set for kind "oauth"
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    lastUsedAt: ts("last_used_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("api_tokens_hash_idx").on(t.tokenHash), index("api_tokens_user_idx").on(t.userId), index("api_tokens_grant_idx").on(t.grantId)],
).enableRLS();

/** Assistants that registered themselves to connect over OAuth. */
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: text("redirect_uris").array().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}).enableRLS();

/** One user's approval of one assistant. Ending it ends every token issued under it. */
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
    refreshHash: text("refresh_hash").notNull(),
    previousRefreshHash: text("previous_refresh_hash"),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("oauth_grants_refresh_idx").on(t.refreshHash), index("oauth_grants_previous_idx").on(t.previousRefreshHash), index("oauth_grants_user_idx").on(t.userId)],
).enableRLS();

export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: ts("expires_at").notNull(),
  grantId: uuid("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }), // set once used
}).enableRLS();

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(),
  descriptionFlagged: boolean("description_flagged").notNull().default(false),
  safeDescription: text("safe_description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: real("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}).enableRLS();

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: text("veg_type").notNull().$type<"veg" | "egg" | "nonveg">(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId)],
).enableRLS();

export const carts = pgTable("carts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  version: integer("version").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();

export const cartItems = pgTable(
  "cart_items",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    quantity: integer("quantity").notNull(),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] })],
).enableRLS();

export const orderPreviews = pgTable(
  "order_previews",
  {
    id: text("id").primaryKey(), // confirmation id (random, unguessable)
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    restaurantId: text("restaurant_id").notNull(),
    addressId: uuid("address_id").notNull().references(() => addresses.id),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    etaMin: integer("eta_min").notNull(),
    needsHighValueAck: boolean("needs_high_value_ack").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("order_previews_user_idx").on(t.userId)],
).enableRLS();

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
    previewId: text("preview_id").notNull().references(() => orderPreviews.id),
    status: text("status").notNull().$type<"PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED">(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    etaMin: integer("eta_min").notNull(),
    addressSnapshot: jsonb("address_snapshot").notNull(),
    idempotencyKey: text("idempotency_key"),
    cancelReason: text("cancel_reason"),
    placedAt: ts("placed_at").notNull().defaultNow(),
    statusChangedAt: ts("status_changed_at").notNull().defaultNow(),
  },
  (t) => [
    index("orders_user_idx").on(t.userId, t.placedAt),
    index("orders_active_idx").on(t.status, t.statusChangedAt),
    uniqueIndex("orders_preview_uq").on(t.previewId),
    uniqueIndex("orders_idem_uq").on(t.userId, t.idempotencyKey),
  ],
).enableRLS();

export const orderItems = pgTable(
  "order_items",
  {
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: integer("unit_price").notNull(),
    vegType: text("veg_type").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
).enableRLS();

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.at)],
).enableRLS();

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // Code-owned agent state (pending confirmation, session constraints) — never written by the model.
    state: jsonb("state").notNull().default(sql`'{}'::jsonb`),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.updatedAt)],
).enableRLS();

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: jsonb("content").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt)],
).enableRLS();
