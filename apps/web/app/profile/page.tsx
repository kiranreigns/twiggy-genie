"use client";
import { ArrowLeft, Check, Copy, Trash } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { allergenName, CITIES, FoodProfileFields, samplePlate, type Taste } from "@/components/FoodProfile";
import { TableShell } from "@/components/TableShell";
import { j, type Profile } from "@/lib/types";

type Tok = { id: string; label: string | null; expiresAt: string; lastUsedAt: string | null };
const date = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function CopyRow({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch { /* clipboard blocked: the text stays selectable */ }
  }
  return (
    <div>
      <p className="text-sm font-semibold">{label}</p>
      <div className="mt-1 flex items-center gap-2 rounded-lg bg-white py-1.5 pr-1.5 pl-3">
        <code className="min-w-0 flex-1 text-sm break-all">{value}</code>
        <button type="button" onClick={copy} className="btn shrink-0 bg-ink px-3 py-1.5 text-sm text-white hover:bg-ink/85">{done ? <><Check weight="bold" />Copied</> : <><Copy weight="bold" />Copy</>}</button>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const router = useRouter();
  const [p, setP] = useState<Profile | null>(null);
  const [taste, setTaste] = useState<Taste>({ diet: "veg", allergens: [], budget: 500 });
  const [save, setSave] = useState<"idle" | "saving" | "saved">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [tokens, setTokens] = useState<Tok[]>([]);
  const [apps, setApps] = useState<{ id: string; name: string; createdAt: string }[]>([]);
  const [mcpUrl, setMcpUrl] = useState("");
  const [fresh, setFresh] = useState<{ token: string; mcp_url: string } | null>(null);

  useEffect(() => {
    j<Profile>("/api/me").then((v) => { setP(v); setTaste({ diet: v.diet, allergens: v.allergens, budget: v.default_budget }); }).catch(() => router.push("/login"));
    j<Tok[]>("/api/me/tokens").then(setTokens).catch(() => {});
    j<typeof apps>("/api/me/connections").then(setApps).catch(() => {});
    j<{ mcp_url: string }>("/api/mcp-info").then((v) => setMcpUrl(v.mcp_url)).catch(() => {});
  }, [router]);

  async function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setErr(null);
    setSave("saving");
    try {
      setP(await j<Profile>("/api/me", {
        method: "PATCH",
        body: JSON.stringify({ name: f.get("name"), diet: taste.diet, allergens: taste.allergens, default_budget: taste.budget, address: { line: String(f.get("line")), city: String(f.get("city")) } }),
      }));
      setSave("saved");
      setTimeout(() => setSave("idle"), 2200);
    } catch (e) {
      setErr((e as Error).message);
      setSave("idle");
    }
  }
  const attempt = (fn: () => Promise<void>) => fn().catch((e: Error) => setErr(e.message));
  const createToken = () => attempt(async () => {
    setFresh(await j("/api/me/tokens", { method: "POST", body: JSON.stringify({ label: "MCP client" }) }));
    setTokens(await j<Tok[]>("/api/me/tokens"));
  });
  const revoke = (id: string) => attempt(async () => {
    await j(`/api/me/tokens/${id}`, { method: "DELETE" });
    setTokens(await j<Tok[]>("/api/me/tokens"));
  });

  const disconnect = (id: string) => attempt(async () => {
    await j(`/api/me/connections/${id}`, { method: "DELETE" });
    setApps(await j<typeof apps>("/api/me/connections"));
  });

  return (
    <TableShell bowls={p ? samplePlate(taste) : []} title="What lands on your plate"
      note={taste.allergens.length ? `Genie never adds anything with ${taste.allergens.map(allergenName).join(", ")}.` : "No allergens set. Genie follows your diet only."}>
      {p && (
        <div className="w-full max-w-lg space-y-12 self-start lg:py-6">
          <form onSubmit={onSave} className="space-y-6">
            <div className="flex items-center justify-between gap-3"><Link href="/" className="inline-flex items-center gap-2 font-semibold hover:text-rani"><ArrowLeft weight="bold" />Back to Genie</Link><button type="button" onClick={async () => { await j("/api/auth/logout", { method: "POST", body: "{}" }); location.href = "/login"; }} className="btn btn-line px-4 py-1.5">Log out</button></div>
            <h2 className="display text-3xl">Your food profile</h2>
            <FoodProfileFields value={taste} onChange={setTaste} />
            <label className="block font-semibold">Name<input name="name" required defaultValue={p.name} className="field mt-1.5 font-normal" /></label>
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <label className="block font-semibold">Delivery address<input name="line" required defaultValue={p.address?.line} className="field mt-1.5 font-normal" /></label>
              <label className="block font-semibold">City<select name="city" defaultValue={p.address?.city} className="field mt-1.5 font-normal">{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
            {err && <p role="alert" className="font-medium text-rani-dark">{err}</p>}
            <button disabled={save === "saving"} className={`btn min-w-44 py-3 text-white ${save === "saved" ? "bg-dhania" : "btn-rani"}`} aria-live="polite">{save === "saved" ? <><Check weight="bold" />Changes saved</> : save === "saving" ? "Saving…" : "Save changes"}</button>
          </form>

          <section className="space-y-4 border-t-2 border-steel pt-10">
            <h2 className="display text-2xl">Order from another AI assistant</h2>
            <p className="text-ink-soft">In ChatGPT or Claude, add a custom connector with this address, then log in here when it asks. Your diet and allergens apply there too.</p>
            {mcpUrl && <div className="rounded-lg bg-haldi-soft p-4"><CopyRow label="Server URL" value={mcpUrl} />{/\/\/(localhost|127\.)/.test(mcpUrl) && <p className="mt-2 text-sm">This address only works for apps on this computer.</p>}</div>}
            {apps.length > 0 && (
              <ul className="divide-y-2 divide-steel-soft">
                {apps.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1"><p className="font-semibold break-words">{a.name}</p><p className="text-sm text-ink-soft">Connected {date(a.createdAt)}</p></div>
                    <button onClick={() => disconnect(a.id)} className="btn btn-line px-3 py-1.5 text-sm"><Trash weight="bold" />Disconnect</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-ink-soft">For an assistant that asks for a token instead, such as Cursor, create one here.</p>
            <button onClick={createToken} className="btn bg-ink text-white hover:bg-ink/85">Create token</button>
            {fresh && (
              <div className="space-y-3 rounded-lg bg-haldi-soft p-4">
                <p className="font-semibold">Copy your token now. You won't see it again.</p>
                <CopyRow label="Token" value={fresh.token} />
                <CopyRow label="Server URL" value={fresh.mcp_url} />
                <p className="text-sm">Send it as the header <code>Authorization: Bearer your-token</code>.</p>
              </div>
            )}
            {tokens.length > 0 && (
              <ul className="divide-y-2 divide-steel-soft">
                {tokens.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 py-3">
                    <div className="flex-1"><p className="font-semibold">{t.label ?? "Token"}</p><p className="text-sm text-ink-soft">{t.lastUsedAt ? `Last used ${date(t.lastUsedAt)}` : "Not used yet"}, expires {date(t.expiresAt)}</p></div>
                    <button onClick={() => revoke(t.id)} className="btn btn-line px-3 py-1.5 text-sm"><Trash weight="bold" />Revoke</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </TableShell>
  );
}
