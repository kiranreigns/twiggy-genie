"use client";
import { ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { samplePlate } from "@/components/FoodProfile";
import { TableShell } from "@/components/TableShell";
import { j, type Profile } from "@/lib/types";

type Ask = { app: string; returns_to: string; name: string; email: string | null; problem?: string };

/** Where ChatGPT and other assistants send people to approve ordering through Twiggy. */
export default function ConnectPage() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [me, setMe] = useState<Profile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toLogin = () => location.replace(`/login?next=${encodeURIComponent(`/connect${location.search}`)}`);

  useEffect(() => {
    Promise.all([j<Ask>(`/api/oauth/request${location.search}`), j<Profile>("/api/me")])
      .then(([a, p]) => { if (a.problem) location.replace(a.problem); else { setAsk(a); setMe(p); } })
      .catch((e: Error & { status?: number }) => (e.status === 401 ? toLogin() : setErr(e.message)));
  }, []);

  async function decide(allow: boolean) {
    setBusy(true);
    setErr(null);
    try {
      const { redirect_to } = await j<{ redirect_to: string }>("/api/oauth/decision", { method: "POST", body: JSON.stringify({ allow, request: Object.fromEntries(new URLSearchParams(location.search)) }) });
      location.replace(redirect_to);
    } catch (e) {
      if ((e as { status?: number }).status === 401) return toLogin();
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  async function switchAccount() {
    await j("/api/auth/logout", { method: "POST", body: "{}" }).catch(() => {});
    toLogin();
  }

  return (
    <TableShell bowls={me ? samplePlate({ diet: me.diet, allergens: me.allergens, budget: me.default_budget }) : []} title="Order from your assistant" note="Your diet, allergies and saved address apply there too.">
      <div className="w-full max-w-md space-y-6">
        {ask && (
          <>
            <h2 className="display text-3xl break-words">Connect {ask.app} to Twiggy?</h2>
            <div>
              <p className="font-semibold">It will be able to</p>
              <ul className="mt-2 list-disc space-y-1.5 pl-5">
                <li>See your food profile, saved address and past orders</li>
                <li>Search restaurants and change your plate</li>
                <li>Place and cancel orders for you</li>
              </ul>
            </div>
            <p className="flex items-start gap-2"><ShieldCheck size={22} weight="fill" className="mt-0.5 shrink-0 text-dhania" /><span>It can't change your profile or address. You can disconnect it from your profile at any time.</span></p>
            <p className="flex items-start gap-2 rounded-lg bg-haldi-soft p-4"><WarningCircle size={22} weight="fill" className="mt-0.5 shrink-0" /><span>You'll be sent to <strong className="break-all">{ask.returns_to}</strong>. Continue only if that's the assistant you were just using.</span></p>
            <div className="flex flex-wrap gap-3">
              <button disabled={busy} onClick={() => decide(true)} className="btn btn-rani px-6 py-3">{busy ? "Connecting…" : "Connect"}</button>
              <button disabled={busy} onClick={() => decide(false)} className="btn btn-line px-6 py-3">Cancel</button>
            </div>
            <p className="text-ink-soft">Logged in as {ask.email ?? ask.name}. <button onClick={switchAccount} className="font-semibold text-ink underline decoration-2 underline-offset-4 hover:text-rani">Use another account</button></p>
          </>
        )}
        {err && <p role="alert" className="flex items-start gap-2 font-medium text-rani-dark"><WarningCircle className="mt-1 shrink-0" weight="fill" />{err}</p>}
      </div>
    </TableShell>
  );
}
