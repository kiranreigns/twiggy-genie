/** OAuth sign-in for assistants, driven by the official MCP client the way ChatGPT and Claude drive it. Needs a running server. */
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.TWIGGY_API_URL ?? "http://localhost:4000";
const CALLBACK = "https://assistant.example/callback";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const form = async (o: Record<string, string>) => {
  const r = await fetch(`${BASE}/oauth/token`, { method: "POST", body: new URLSearchParams(o) });
  return { status: r.status, body: (await r.json()) as any };
};
async function session(): Promise<string> {
  const r = await post("/api/auth/signup", { email: `oauth-${randomBytes(6).toString("hex")}@twiggy.test`, password: "testing12345", name: "OAuth Test", city: "Pune", diet: "veg", allergens: ["peanut"], default_budget: 400 });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const register = async (redirect_uris = [CALLBACK]) => (await (await post("/oauth/register", { client_name: "Test Assistant", redirect_uris })).json()) as { client_id: string };
const pkce = () => { const verifier = randomBytes(32).toString("base64url"); return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }; };
async function connect(cookie: string) {
  const { client_id } = await register(), { verifier, challenge } = pkce();
  const request = { client_id, redirect_uri: CALLBACK, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s1", resource: `${BASE}/mcp` };
  const { redirect_to } = (await (await post("/api/oauth/decision", { allow: true, request }, { cookie })).json()) as { redirect_to: string };
  const code = new URL(redirect_to).searchParams.get("code")!;
  return { client_id, request, redirect_to, code, exchange: { grant_type: "authorization_code", client_id, code, redirect_uri: CALLBACK, code_verifier: verifier } };
}
const mcpStatus = async (token: string) => (await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).status;

describe("OAuth sign-in", () => {
  it("takes the official MCP client from a 401 to a working tool call", async () => {
    const cookie = await session();
    let sentTo: URL | undefined, info: any, tokens: any, verifier = "";
    const provider: OAuthClientProvider = {
      redirectUrl: CALLBACK, clientMetadata: { client_name: "Test Assistant", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" }, state: () => "xyz",
      clientInformation: () => info, saveClientInformation: (i) => void (info = i), tokens: () => tokens, saveTokens: (t) => void (tokens = t),
      redirectToAuthorization: (u) => void (sentTo = u), saveCodeVerifier: (v) => void (verifier = v), codeVerifier: () => verifier,
    };
    const first = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { authProvider: provider });
    await expect(new Client({ name: "t", version: "1" }).connect(first)).rejects.toThrow(UnauthorizedError);
    expect(sentTo!.searchParams.get("resource")).toBe(`${BASE}/mcp`);

    const page = new URL((await fetch(sentTo!, { redirect: "manual" })).headers.get("location")!);
    expect(page.pathname).toBe("/connect");
    const ask = await (await fetch(`${BASE}/api/oauth/request${page.search}`, { headers: { cookie } })).json();
    expect(ask).toMatchObject({ app: "Test Assistant", returns_to: "assistant.example" });
    const { redirect_to } = (await (await post("/api/oauth/decision", { allow: true, request: Object.fromEntries(page.searchParams) }, { cookie })).json()) as { redirect_to: string };
    const done = new URL(redirect_to).searchParams;
    expect([done.get("state"), done.get("iss")]).toEqual(["xyz", BASE]);
    await first.finishAuth(done.get("code")!);

    const client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { authProvider: provider }));
    const me = (await client.callTool({ name: "get_profile", arguments: {} })) as any;
    expect(me.structuredContent).toMatchObject({ name: "OAuth Test", allergens: ["peanut"] });
    await client.close();
    // The connection reaches /mcp only: not the profile, more tokens, or approving other apps.
    const bearer = { authorization: `Bearer ${tokens.access_token}` };
    expect((await fetch(`${BASE}/api/me`, { headers: bearer })).status).toBe(401);
    expect((await post("/api/me/tokens", {}, bearer)).status).toBe(401);
  });

  it("tells assistants they can stay signed in", async () => {
    const meta = async (path: string) => ((await (await fetch(`${BASE}/.well-known/${path}`)).json()) as any).scopes_supported;
    expect(await meta("oauth-authorization-server")).toEqual(["orders", "offline_access"]);
    expect(await meta("oauth-protected-resource/mcp")).toEqual(["orders"]);
    const { body } = await form((await connect(await session())).exchange);
    expect(body.scope).toBe("orders offline_access");
    expect(body.refresh_token).toBeTruthy();
  });

  it("uses a code once, and ends the connection if it is used again", async () => {
    const c = await connect(await session());
    const wrong = await form({ ...c.exchange, code_verifier: pkce().verifier });
    expect([wrong.status, wrong.body.error]).toEqual([400, "invalid_grant"]);
    expect((await form({ ...c.exchange, redirect_uri: "https://assistant.example/other" })).body.error).toBe("invalid_grant");
    expect((await form({ ...c.exchange, client_id: (await register()).client_id })).body.error).toBe("invalid_grant");
    const ok = await form(c.exchange);
    expect(await mcpStatus(ok.body.access_token)).toBe(200);
    expect((await form(c.exchange)).body.error).toBe("invalid_grant");
    expect(await mcpStatus(ok.body.access_token)).toBe(401);
  });

  it("rotates refresh tokens, and ends the connection if an old one comes back", async () => {
    const c = await connect(await session()), a = (await form(c.exchange)).body;
    const refresh = (refresh_token: string) => form({ grant_type: "refresh_token", client_id: c.client_id, refresh_token });
    const b = (await refresh(a.refresh_token)).body;
    expect(await mcpStatus(b.access_token)).toBe(200);
    expect((await refresh(a.refresh_token)).body.error).toBe("invalid_grant");
    expect(await mcpStatus(b.access_token)).toBe(401);
    expect((await refresh(b.refresh_token)).body.error).toBe("invalid_grant");
  });

  it("lets the owner, and only the owner, disconnect an assistant", async () => {
    const cookie = await session(), other = await session(), c = await connect(cookie), t = (await form(c.exchange)).body;
    const [conn] = (await (await fetch(`${BASE}/api/me/connections`, { headers: { cookie } })).json()) as { id: string; name: string }[];
    expect(conn!.name).toBe("Test Assistant");
    const drop = (k: string) => fetch(`${BASE}/api/me/connections/${conn!.id}`, { method: "DELETE", headers: { cookie: k } });
    expect((await drop(other)).status).toBe(404);
    expect(await mcpStatus(t.access_token)).toBe(200);
    expect((await drop(cookie)).status).toBe(200);
    expect(await mcpStatus(t.access_token)).toBe(401);
  });

  it("never redirects to an address that wasn't registered, and refuses unsafe ones", async () => {
    const { client_id } = await register(["https://assistant.example/callback", "http://localhost:3118/callback"]);
    const go = (o: Record<string, string>) => fetch(`${BASE}/oauth/authorize?${new URLSearchParams({ client_id, response_type: "code", code_challenge: pkce().challenge, code_challenge_method: "S256", redirect_uri: CALLBACK, ...o })}`, { redirect: "manual" });
    for (const redirect_uri of ["https://evil.example/callback", "https://assistant.example/callback/../x", "https://assistant.example.evil.example/callback", "http://localhost:9/other"]) expect((await go({ redirect_uri })).status, redirect_uri).toBe(400);
    expect((await go({ client_id: "tgc_nope" })).status).toBe(400);
    expect((await go({ redirect_uri: "http://localhost:51234/callback" })).headers.get("location")).toMatch(/\/connect\?/); // desktop apps change port
    for (const [o, error] of [[{ code_challenge_method: "plain" }, "invalid_request"], [{ response_type: "token" }, "unsupported_response_type"], [{ resource: "https://other.example/mcp" }, "invalid_target"]] as const) {
      const u = new URL((await go(o)).headers.get("location")!);
      expect([u.origin, u.searchParams.get("error"), u.searchParams.get("iss")]).toEqual(["https://assistant.example", error, BASE]);
    }
    for (const uri of ["http://assistant.example/cb", "javascript:alert(1)", "https://u:p@assistant.example/cb"]) expect((await post("/oauth/register", { redirect_uris: [uri] })).status, uri).toBe(400);
  });

  it("needs a signed-in person to approve, not an API token, and passes on a refusal", async () => {
    const { client_id } = await register();
    const request = { client_id, redirect_uri: CALLBACK, response_type: "code", code_challenge: pkce().challenge, code_challenge_method: "S256" };
    expect((await post("/api/oauth/decision", { allow: true, request })).status).toBe(401);
    const { token } = (await (await post("/api/eval/token", { diet: "veg", allergens: [], city: "Pune", budget: 500 })).json()) as { token: string };
    expect(await mcpStatus(token)).toBe(200); // a real token, refused below only because it is a token
    expect((await post("/api/oauth/decision", { allow: true, request }, { authorization: `Bearer ${token}` })).status).toBe(401);
    const { redirect_to } = (await (await post("/api/oauth/decision", { allow: false, request }, { cookie: await session() })).json()) as { redirect_to: string };
    expect(redirect_to).toContain("error=access_denied");
    expect(redirect_to).not.toContain("code=");
  });
});
