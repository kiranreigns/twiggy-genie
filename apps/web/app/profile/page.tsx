"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ALLERGENS } from "@/components/AuthForm";
import { j, type Profile } from "@/lib/types";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
type Tok = { id: string; label: string | null; expiresAt: string; lastUsedAt: string | null };

export default function ProfilePage() {
  const router = useRouter();
  const [p, setP] = useState<Profile | null>(null);
  const [saved, setSaved] = useState(false);
  const [tokens, setTokens] = useState<Tok[]>([]);
  const [newToken, setNewToken] = useState<{ token: string; mcp_url: string } | null>(null);

  useEffect(() => {
    j<Profile>("/api/me").then(setP).catch(() => router.push("/login"));
    j<Tok[]>("/api/me/tokens").then(setTokens).catch(() => {});
  }, [router]);
  if (!p) return null;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: f.get("name"), diet: f.get("diet"), allergens: p!.allergens, default_budget: Number(f.get("budget")),
      address: { line: String(f.get("line")), city: String(f.get("city")) },
    };
    setP(await j<Profile>("/api/me", { method: "PATCH", body: JSON.stringify(body) }));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }
  async function createToken() {
    setNewToken(await j("/api/me/tokens", { method: "POST", body: JSON.stringify({ label: "MCP client" }) }));
    setTokens(await j<Tok[]>("/api/me/tokens"));
  }
  async function revoke(id: string) {
    await j(`/api/me/tokens/${id}`, { method: "DELETE" });
    setTokens(await j<Tok[]>("/api/me/tokens"));
  }

  const input = "w-full rounded-lg border border-stone-300 bg-white px-3 py-2";
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your profile</h1>
        <a href="/" className="text-brand">← Back to Genie</a>
      </div>
      <form onSubmit={save} className="space-y-3 rounded-2xl bg-white p-6 ring-1 ring-stone-200">
        <label className="block text-sm">Name<input name="name" defaultValue={p.name} className={input} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">Diet
            <select name="diet" defaultValue={p.diet} className={input}>
              <option value="veg">Vegetarian</option><option value="eggetarian">Eggetarian</option><option value="jain">Jain</option><option value="nonveg">Non-vegetarian</option>
            </select>
          </label>
          <label className="block text-sm">Default budget (₹)<input name="budget" type="number" min={50} defaultValue={p.default_budget} className={input} /></label>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <label className="col-span-2 block text-sm">Address<input name="line" defaultValue={p.address?.line} className={input} /></label>
          <label className="block text-sm">City<select name="city" defaultValue={p.address?.city} className={input}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        </div>
        <div>
          <p className="mb-1 text-sm">Allergens</p>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => (
              <button type="button" key={a} onClick={() => setP({ ...p, allergens: p.allergens.includes(a) ? p.allergens.filter((x) => x !== a) : [...p.allergens, a] })}
                className={`rounded-full px-3 py-1 text-sm ring-1 ${p.allergens.includes(a) ? "bg-red-50 text-red-700 ring-red-300" : "ring-stone-300"}`}>{a.replace("_", " ")}</button>
            ))}
          </div>
        </div>
        <button className="rounded-lg bg-brand px-4 py-2 font-semibold text-white">{saved ? "Saved ✓" : "Save"}</button>
      </form>

      <section className="space-y-3 rounded-2xl bg-white p-6 ring-1 ring-stone-200">
        <h2 className="text-lg font-semibold">Use Twiggy from any AI assistant (MCP)</h2>
        <p className="text-sm text-stone-600">Create a personal token and add Twiggy as a remote MCP server in Claude Desktop, Cursor or MCP Inspector. Your diet, allergens and confirmation rules apply there too.</p>
        <button onClick={createToken} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white">Create MCP token</button>
        {newToken && (
          <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm ring-1 ring-amber-200">
            <p className="font-medium">Copy it now: it won't be shown again.</p>
            <code className="block break-all">{newToken.token}</code>
            <p>Server URL: <code>{newToken.mcp_url}</code> · Header: <code>Authorization: Bearer &lt;token&gt;</code></p>
          </div>
        )}
        <ul className="divide-y text-sm">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between py-2">
              <span>{t.label} · expires {new Date(t.expiresAt).toLocaleDateString()} {t.lastUsedAt ? `· last used ${new Date(t.lastUsedAt).toLocaleString()}` : ""}</span>
              <button onClick={() => revoke(t.id)} className="text-red-600">Revoke</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
