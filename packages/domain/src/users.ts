import { createHash, randomBytes } from "node:crypto";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { DB } from "@twiggy/db";
import { tables } from "@twiggy/db";
import { DomainError, type Diet, type Profile } from "@twiggy/contracts";
import { CITY_CENTROIDS } from "./geo";

const { users, addresses, apiTokens } = tables;
export type User = typeof users.$inferSelect;
export type Address = typeof addresses.$inferSelect;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Deterministic small offset so users in one city don't all sit on the exact centroid. */
function jitter(seed: string, city: string) {
  const c = CITY_CENTROIDS[city] ?? CITY_CENTROIDS.Bengaluru!;
  const h = createHash("sha256").update(seed).digest();
  const dx = ((h[0]! / 255) - 0.5) * 0.02;
  const dy = ((h[1]! / 255) - 0.5) * 0.02;
  return { lat: c.lat + dx, lng: c.lng + dy };
}

export class UserService {
  constructor(private db: DB) {}

  async create(input: {
    email?: string | null; password?: string | null; name: string; city: string; diet: Diet; allergens: string[];
    defaultBudget: number; addressLine?: string; isEvalUser?: boolean;
  }): Promise<User> {
    const passwordHash = input.password ? await argonHash(input.password) : null;
    return this.db.transaction(async (tx) => {
      if (input.email) {
        const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email.toLowerCase()));
        if (existing.length) throw new DomainError("CONFLICT", "An account with this email already exists");
      }
      const [u] = await tx
        .insert(users)
        .values({
          email: input.email?.toLowerCase() ?? null, passwordHash, name: input.name, diet: input.diet,
          allergens: [...new Set(input.allergens)], defaultBudget: input.defaultBudget, isEvalUser: !!input.isEvalUser,
        })
        .returning();
      const loc = jitter(u!.id, input.city);
      await tx.insert(addresses).values({
        userId: u!.id, label: "Home", line: input.addressLine ?? `${input.city} city centre`, city: input.city, ...loc, isDefault: true,
      });
      return u!;
    });
  }

  async verifyLogin(email: string, password: string): Promise<User> {
    const [u] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase()));
    // Always run a verify to keep timing similar for unknown emails.
    const ok = u?.passwordHash
      ? await argonVerify(u.passwordHash, password)
      : (await argonVerify("$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$2yEJFb5Q9X7gGvBQw0x1c1ZtYbYk0RkqH2c7Yf6b1jQ", password).catch(() => false), false);
    if (!u || !ok) throw new DomainError("UNAUTHORIZED", "Invalid email or password");
    return u;
  }

  async get(userId: string): Promise<User> {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!u) throw new DomainError("UNAUTHORIZED", "User not found");
    return u;
  }

  async defaultAddress(userId: string): Promise<Address | null> {
    const [a] = await this.db
      .select()
      .from(addresses)
      .where(eq(addresses.userId, userId))
      .orderBy(desc(addresses.isDefault), desc(addresses.createdAt))
      .limit(1);
    return a ?? null;
  }

  async profile(userId: string): Promise<Profile> {
    const u = await this.get(userId);
    const a = await this.defaultAddress(userId);
    return {
      user_id: u.id, name: u.name, email: u.email, diet: u.diet, allergens: u.allergens as Profile["allergens"],
      default_budget: u.defaultBudget, address: a ? { label: a.label, line: a.line, city: a.city } : null,
    };
  }

  async updateProfile(
    userId: string,
    p: { name?: string; diet?: Diet; allergens?: string[]; default_budget?: number; address?: { line: string; city: string; lat?: number; lng?: number } },
  ): Promise<Profile> {
    await this.db.transaction(async (tx) => {
      const set: Partial<User> = {};
      if (p.name !== undefined) set.name = p.name;
      if (p.diet !== undefined) set.diet = p.diet;
      if (p.allergens !== undefined) set.allergens = [...new Set(p.allergens)];
      if (p.default_budget !== undefined) set.defaultBudget = p.default_budget;
      if (Object.keys(set).length) await tx.update(users).set(set).where(eq(users.id, userId));
      if (p.address) {
        const loc = p.address.lat !== undefined && p.address.lng !== undefined ? { lat: p.address.lat, lng: p.address.lng } : jitter(userId + p.address.line, p.address.city);
        await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
        await tx.insert(addresses).values({ userId, label: "Home", line: p.address.line, city: p.address.city, ...loc, isDefault: true });
      }
    });
    return this.profile(userId);
  }

  // ----- opaque bearer tokens (MCP / eval / agent) -----
  async issueToken(userId: string, kind: "mcp" | "eval" | "agent", ttlMs: number, label?: string): Promise<{ token: string; expiresAt: Date }> {
    const token = `tg_${kind}_${randomBytes(32).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + ttlMs);
    await this.db.insert(apiTokens).values({ userId, tokenHash: sha256(token), kind, label, expiresAt });
    return { token, expiresAt };
  }

  /** Genie takes one short-lived token per message, so recent ones are a count of recent use. */
  async checkDailyUse(userId: string, limits: { perUser: number; total: number }): Promise<void> {
    if (!limits.perUser && !limits.total) return;
    const [n] = await this.db
      .select({ total: sql<number>`count(*)::int`, mine: sql<number>`(count(*) filter (where ${apiTokens.userId} = ${userId}))::int` })
      .from(apiTokens)
      .where(and(eq(apiTokens.kind, "agent"), gt(apiTokens.createdAt, sql`now() - interval '24 hours'`)));
    if (limits.perUser && n!.mine >= limits.perUser) throw new DomainError("LIMIT_REACHED", "You've reached today's message limit. Your plate is saved, so try again tomorrow.");
    if (limits.total && n!.total >= limits.total) throw new DomainError("LIMIT_REACHED", "Genie is fully booked for today. Your plate is saved, so try again tomorrow.");
  }

  async resolveToken(token: string): Promise<User | null> {
    if (!token.startsWith("tg_") || token.length > 200) return null;
    const [row] = await this.db
      .select({ id: apiTokens.id, userId: apiTokens.userId, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, sha256(token)), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, sql`now()`)));
    if (!row) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await this.db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
    }
    return this.get(row.userId).catch(() => null);
  }

  async listTokens(userId: string) {
    return this.db
      .select({ id: apiTokens.id, kind: apiTokens.kind, label: apiTokens.label, expiresAt: apiTokens.expiresAt, lastUsedAt: apiTokens.lastUsedAt, createdAt: apiTokens.createdAt })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), eq(apiTokens.kind, "mcp"), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, sql`now()`)))
      .orderBy(desc(apiTokens.createdAt));
  }

  async revokeToken(userId: string, tokenId: string) {
    await this.db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)));
  }
}
