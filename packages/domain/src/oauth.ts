import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { tables, type DB } from "@twiggy/db";
import { DomainError } from "@twiggy/contracts";
import { sha256 } from "./users";

const { apiTokens, oauthClients, oauthCodes, oauthGrants } = tables;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type OAuthClient = typeof oauthClients.$inferSelect;
export type OAuthTokens = { access_token: string; refresh_token: string; expires_in: number };

const CODE_TTL_MS = 60_000;
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const secret = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https anywhere, or http on this computer (desktop apps). Nothing else, so a code can't leak over plain http or to an odd scheme. */
export function isAllowedRedirect(uri: string): boolean {
  if (!URL.canParse(uri)) return false;
  const u = new URL(uri);
  if (u.hash || u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
}

/** Exact match, except that a desktop app may use a different port each time, and localhost or 127.0.0.1 (RFC 8252). */
export function redirectMatches(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  if (!isAllowedRedirect(uri)) return false;
  const u = new URL(uri);
  if (u.protocol !== "http:") return false;
  return registered.some((r) => {
    const x = new URL(r);
    return x.protocol === "http:" && LOOPBACK.has(x.hostname) && x.pathname === u.pathname && x.search === u.search;
  });
}

/** OAuth 2.1 for MCP clients such as ChatGPT: public clients, PKCE, short access tokens and rotating refresh tokens. Only hashes are stored. */
export class OAuthService {
  constructor(private db: DB) {}

  async register(name: string, redirectUris: string[]): Promise<OAuthClient> {
    const [c] = await this.db.insert(oauthClients).values({ id: secret("tgc_"), name, redirectUris }).returning();
    return c!;
  }

  async client(id: string): Promise<OAuthClient | null> {
    const [c] = await this.db.select().from(oauthClients).where(eq(oauthClients.id, id));
    return c ?? null;
  }

  async createCode(i: { clientId: string; userId: string; redirectUri: string; codeChallenge: string }): Promise<string> {
    const code = secret("tgo_");
    await this.db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date(Date.now() - 24 * 3600 * 1000)));
    await this.db.insert(oauthCodes).values({ ...i, codeHash: sha256(code), expiresAt: new Date(Date.now() + CODE_TTL_MS) });
    return code;
  }

  /** Null means invalid_grant. A code works once; using it again ends the connection it created. */
  async exchangeCode(i: { code: string; clientId: string; redirectUri: string; verifier: string }): Promise<OAuthTokens | null> {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(oauthCodes).where(eq(oauthCodes.codeHash, sha256(i.code))).for("update");
      if (!c || c.clientId !== i.clientId) return null;
      if (c.grantId) {
        await this.end(tx, c.grantId);
        return null;
      }
      const challenge = createHash("sha256").update(i.verifier).digest("base64url");
      if (c.expiresAt <= new Date() || c.redirectUri !== i.redirectUri || challenge !== c.codeChallenge) return null;
      const refresh = secret("tgr_");
      const [g] = await tx
        .insert(oauthGrants)
        .values({ userId: c.userId, clientId: c.clientId, refreshHash: sha256(refresh), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) })
        .returning();
      await tx.update(oauthCodes).set({ grantId: g!.id }).where(eq(oauthCodes.codeHash, c.codeHash));
      return this.accessFor(tx, g!, refresh);
    });
  }

  /** Every refresh replaces the refresh token. Seeing a replaced one again means it was copied, so the connection ends. */
  async refresh(token: string, clientId: string): Promise<OAuthTokens | null> {
    const h = sha256(token);
    return this.db.transaction(async (tx) => {
      const [g] = await tx.select().from(oauthGrants).where(and(eq(oauthGrants.refreshHash, h), eq(oauthGrants.clientId, clientId))).for("update");
      if (!g) {
        const [old] = await tx.select().from(oauthGrants).where(and(eq(oauthGrants.previousRefreshHash, h), eq(oauthGrants.clientId, clientId)));
        if (old) await this.end(tx, old.id);
        return null;
      }
      if (g.revokedAt || g.expiresAt <= new Date()) return null;
      const next = secret("tgr_");
      await tx
        .update(oauthGrants)
        .set({ refreshHash: sha256(next), previousRefreshHash: h, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) })
        .where(eq(oauthGrants.id, g.id));
      return this.accessFor(tx, g, next);
    });
  }

  async connections(userId: string) {
    return this.db
      .select({ id: oauthGrants.id, name: oauthClients.name, createdAt: oauthGrants.createdAt })
      .from(oauthGrants)
      .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
      .where(and(eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt), gt(oauthGrants.expiresAt, new Date())))
      .orderBy(desc(oauthGrants.createdAt));
  }

  async disconnect(userId: string, grantId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [g] = await tx.select({ id: oauthGrants.id }).from(oauthGrants).where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.userId, userId)));
      if (!g) throw new DomainError("NOT_FOUND", "No such connection");
      await this.end(tx, g.id);
    });
  }

  private async accessFor(tx: Tx, g: { id: string; userId: string }, refresh_token: string): Promise<OAuthTokens> {
    const access_token = secret("tg_oauth_");
    await tx.insert(apiTokens).values({ userId: g.userId, tokenHash: sha256(access_token), kind: "oauth", grantId: g.id, expiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000) });
    return { access_token, refresh_token, expires_in: ACCESS_TTL_S };
  }

  private async end(tx: Tx, grantId: string) {
    const revokedAt = new Date();
    await tx.update(oauthGrants).set({ revokedAt }).where(and(eq(oauthGrants.id, grantId), isNull(oauthGrants.revokedAt)));
    await tx.update(apiTokens).set({ revokedAt }).where(and(eq(apiTokens.grantId, grantId), isNull(apiTokens.revokedAt)));
  }
}
