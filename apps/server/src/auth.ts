import type { FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";
import { DomainError } from "@twiggy/contracts";
import type { AppContext } from "./context";
import type { User } from "@twiggy/domain";

export const SESSION_COOKIE = "tg_session";
const SESSION_TTL_S = 7 * 24 * 3600;

const key = (ctx: AppContext) => new TextEncoder().encode(ctx.config.JWT_SECRET);

export async function issueSession(ctx: AppContext, reply: FastifyReply, userId: string) {
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_S}s`)
    .setAudience("twiggy-web")
    .sign(key(ctx));
  reply.setCookie(SESSION_COOKIE, jwt, {
    httpOnly: true,
    sameSite: "lax",
    secure: ctx.config.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
  return jwt;
}

/** Resolves the caller from (1) Bearer opaque token, (2) Bearer session JWT, or (3) session cookie. */
export async function resolveUser(ctx: AppContext, req: FastifyRequest): Promise<User | null> {
  const authz = req.headers.authorization;
  const bearer = authz?.toLowerCase().startsWith("bearer ") ? authz.slice(7).trim() : undefined;
  // A connected assistant may use /mcp and nothing else: not the profile, and not the creation of further tokens.
  if (bearer?.startsWith("tg_oauth_")) return null;
  if (bearer?.startsWith("tg_")) return ctx.users.resolveToken(bearer);
  const jwt = bearer ?? req.cookies?.[SESSION_COOKIE];
  if (!jwt) return null;
  try {
    const { payload } = await jwtVerify(jwt, key(ctx), { audience: "twiggy-web" });
    return payload.sub ? await ctx.users.get(payload.sub).catch(() => null) : null;
  } catch {
    return null;
  }
}

export async function requireUser(ctx: AppContext, req: FastifyRequest): Promise<User> {
  const u = await resolveUser(ctx, req);
  if (!u) throw new DomainError("UNAUTHORIZED", "Authentication required");
  return u;
}
