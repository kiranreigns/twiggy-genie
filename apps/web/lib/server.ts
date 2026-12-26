/** Server-only helpers for talking to the Twiggy API from Next.js route handlers. */
export const API_URL = process.env.TWIGGY_API_URL ?? "http://localhost:4000";

export async function api<T>(path: string, init: RequestInit & { cookie?: string | null } = {}): Promise<{ status: number; data: T }> {
  const { cookie, headers, ...rest } = init;
  const r = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(headers as Record<string, string>) },
    cache: "no-store",
  });
  const data = (await r.json().catch(() => ({}))) as T;
  return { status: r.status, data };
}
