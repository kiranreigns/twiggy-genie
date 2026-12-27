import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { DomainError } from "@twiggy/contracts";
import { isAllowedRedirect, redirectMatches, type OAuthClient } from "@twiggy/domain";
import { requireUser } from "./auth";
import type { AppContext } from "./context";

const SCOPE = "orders";
/** Every connection gets a refresh token. ChatGPT looks for this scope to know it can stay signed in. It isn't a permission on /mcp, so only the sign-in side lists it. */
const GRANTED = [SCOPE, "offline_access"];
const text = z.string().max(2000);
const AuthorizeQuery = z.object({
  client_id: text, redirect_uri: text, response_type: text.optional(), state: text.optional(), scope: text.optional(),
  code_challenge: text.optional(), code_challenge_method: text.optional(), resource: text.optional(),
});
type AuthorizeQuery = z.infer<typeof AuthorizeQuery>;

/**
 * Sign-in for assistants that can't be given a token by hand (ChatGPT, Claude on the web), following the MCP authorization spec.
 * This API is both the resource (/mcp) and the authorization server. The sign-in and consent page is the web app's /connect.
 */
export function registerOAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  const { oauth, config } = ctx;
  const issuer = config.PUBLIC_BASE_URL;
  const resource = `${issuer}/mcp`;
  const isUs = (r?: string) => r === undefined || [resource, issuer].includes(r.replace(/\/$/, ""));

  const resourceMetadata = async () => ({ resource, authorization_servers: [issuer], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "Twiggy" });
  app.get("/.well-known/oauth-protected-resource", resourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", resourceMetadata);
  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    scopes_supported: GRANTED,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  }));

  const fail = (reply: FastifyReply, error: string, error_description: string, status = 400) =>
    reply.status(status).header("Cache-Control", "no-store").send({ error, error_description });

  /** Every answer to the client, good or bad, names this server as the issuer (RFC 9207). */
  const back = (q: AuthorizeQuery, params: Record<string, string>) => {
    const u = new URL(q.redirect_uri);
    for (const [k, v] of Object.entries({ ...params, ...(q.state !== undefined ? { state: q.state } : {}), iss: issuer })) u.searchParams.set(k, v);
    return u.href;
  };

  /** Checks a request before anyone is asked to approve it. An unknown client or address is never redirected to. */
  const check = async (raw: unknown): Promise<{ q: AuthorizeQuery; client: OAuthClient; problem?: string }> => {
    const parsed = AuthorizeQuery.safeParse(raw);
    const client = parsed.success ? await oauth.client(parsed.data.client_id) : null;
    if (!parsed.success || !client || !redirectMatches(client.redirectUris, parsed.data.redirect_uri)) {
      throw new DomainError("VALIDATION", "This connection request isn't valid. Go back to your assistant and start connecting Twiggy again.");
    }
    const q = parsed.data;
    const error = q.response_type !== "code" ? "unsupported_response_type"
      : q.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(q.code_challenge ?? "") ? "invalid_request"
      : !isUs(q.resource) ? "invalid_target" : undefined;
    return { q, client, ...(error ? { problem: back(q, { error }) } : {}) };
  };

  app.get("/oauth/authorize", async (req, reply) => {
    const { q, problem } = await check(req.query);
    return reply.redirect(problem ?? `${config.WEB_BASE_URL}/connect?${new URLSearchParams(q as Record<string, string>)}`);
  });

  // ----- called by the /connect page with the signed-in person's session -----
  const sessionUser = (req: Parameters<typeof requireUser>[1]) => {
    // An API token must not be able to approve new connections for its owner.
    if (req.headers.authorization) throw new DomainError("UNAUTHORIZED", "Log in to approve a connection");
    return requireUser(ctx, req);
  };
  app.get("/api/oauth/request", async (req) => {
    const u = await sessionUser(req);
    const { q, client, problem } = await check(req.query);
    return { app: client.name, returns_to: new URL(q.redirect_uri).host, name: u.name, email: u.email, ...(problem ? { problem } : {}) };
  });
  app.post("/api/oauth/decision", async (req) => {
    const u = await sessionUser(req);
    const { allow, request } = z.object({ allow: z.boolean(), request: z.unknown() }).parse(req.body);
    const { q, client, problem } = await check(request);
    if (problem) return { redirect_to: problem };
    if (!allow) return { redirect_to: back(q, { error: "access_denied" }) };
    const code = await oauth.createCode({ clientId: client.id, userId: u.id, redirectUri: q.redirect_uri, codeChallenge: q.code_challenge! });
    return { redirect_to: back(q, { code }) };
  });
  app.get("/api/me/connections", async (req) => oauth.connections((await requireUser(ctx, req)).id));
  app.delete("/api/me/connections/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await oauth.disconnect((await requireUser(ctx, req)).id, id);
    return { ok: true };
  });

  // ----- called by the assistant -----
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: "1 minute" } } });
  app.post("/oauth/register", limit(20), async (req, reply) => {
    const p = z.object({ client_name: z.string().trim().min(1).max(80).catch("An assistant"), redirect_uris: z.array(z.string().max(500)).min(1).max(10) }).safeParse(req.body);
    if (!p.success || !p.data.redirect_uris.every(isAllowedRedirect)) return fail(reply, "invalid_redirect_uri", "redirect_uris must be https, or http on localhost");
    const c = await oauth.register(p.data.client_name, p.data.redirect_uris);
    return reply.status(201).header("Cache-Control", "no-store").send({
      client_id: c.id, client_id_issued_at: Math.floor(c.createdAt.getTime() / 1000), client_name: c.name, redirect_uris: c.redirectUris,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: GRANTED.join(" "),
    });
  });

  // Form bodies are accepted for this route only, so no cookie-based route can be driven by a plain HTML form.
  void app.register(async (scoped) => {
    scoped.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
    scoped.post("/oauth/token", limit(60), async (req, reply) => {
      const p = z.object({
        grant_type: text, client_id: text, code: text.optional(), redirect_uri: text.optional(), code_verifier: text.optional(), refresh_token: text.optional(), resource: text.optional(),
      }).safeParse(req.body);
      if (!p.success) return fail(reply, "invalid_request", "grant_type and client_id are required");
      const b = p.data;
      if (!isUs(b.resource)) return fail(reply, "invalid_target", `This server only issues tokens for ${resource}`);
      if (!(await oauth.client(b.client_id))) return fail(reply, "invalid_client", "Unknown client", 401);
      let tokens;
      if (b.grant_type === "authorization_code") {
        if (!b.code || !b.redirect_uri || !b.code_verifier) return fail(reply, "invalid_request", "code, redirect_uri and code_verifier are required");
        tokens = await oauth.exchangeCode({ code: b.code, clientId: b.client_id, redirectUri: b.redirect_uri, verifier: b.code_verifier });
      } else if (b.grant_type === "refresh_token") {
        if (!b.refresh_token) return fail(reply, "invalid_request", "refresh_token is required");
        tokens = await oauth.refresh(b.refresh_token, b.client_id);
      } else return fail(reply, "unsupported_grant_type", "Use authorization_code or refresh_token");
      if (!tokens) return fail(reply, "invalid_grant", "The code or refresh token is invalid, expired or already used");
      return reply.header("Cache-Control", "no-store").send({ ...tokens, token_type: "Bearer", scope: GRANTED.join(" ") });
    });
  });
}
