"use client";
import { useChat } from "@ai-sdk/react";
import { ArrowUp, ClockCounterClockwise, Microphone, NotePencil, SignOut, SpeakerHigh, SpeakerSlash, Stop, UserCircle } from "@phosphor-icons/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import { FINE, gsap, reducedMotion, secs, useGSAP } from "@/lib/gsap";
import { j, platesOf, type Cart, type Order, type Preview, type Profile } from "@/lib/types";
import { useCart, type CartStore } from "@/lib/cart";
import { useVoice } from "@/lib/voice";
import { DishShelf, LiveOrderCard, type Pick, PreviewCard } from "./Cards";
import { CartPanel } from "./CartPanel";
import { Craving } from "./Craving";
import { allergenName } from "./FoodProfile";
import { Logo } from "./Logo";
import { NoticeBar } from "./NoticeBar";
import { PastOrders } from "./PastOrders";
import { Rupees } from "./Rupees";
import { Sheet } from "./Sheet";
import { type Step, ToolTrace } from "./ToolTrace";

const WIDE = "(min-width: 1024px)";
const useWide = () => useSyncExternalStore((f) => { const m = matchMedia(WIDE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia(WIDE).matches, () => true);

/** Shows while Genie works: steam off a hot katori. */
function Steam() {
  const el = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    if (reducedMotion()) return;
    gsap.fromTo(".wisp", { strokeDashoffset: 1, opacity: 0 }, { keyframes: [{ ...FINE, strokeDashoffset: 0.3, opacity: 1, duration: 0.7 }, { ...FINE, strokeDashoffset: -0.6, opacity: 0, duration: 0.8 }], stagger: { each: 0.28, repeat: -1 }, ease: "sine.inOut" });
  }, { scope: el });
  return (
    <div ref={el} className="flex items-center gap-3 py-2" role="status">
      <svg viewBox="0 0 48 48" className="size-11" aria-hidden>
        {[16, 24, 32].map((x) => <path key={x} className="wisp" d={`M${x} 24c-5-5 5-8 0-13s3-6 0-9`} pathLength={1} strokeDasharray="0.6 1" fill="none" stroke="#d81b60" strokeWidth={3} strokeLinecap="round" />)}
        <path d="M6 28h36c0 10-7 16-18 16S6 38 6 28Z" fill="#aebbc2" /><rect x={4} y={26} width={40} height={5} rx={2.5} fill="#2b1033" />
      </svg>
      <span className="text-ink-soft">Genie is on it</span>
    </div>
  );
}

/** Groups consecutive tool calls so a turn reads as steps, then answer, then things to act on. */
function layout(m: UIMessage) {
  const out: ({ t: "text"; text: string } | { t: "steps"; steps: Step[] } | { t: "preview"; data: Preview } | { t: "order"; data: Order })[] = [];
  const picks = new Map<string, Pick>();
  m.parts.forEach((p, i) => {
    if (p.type === "text") { if (p.text.trim()) out.push({ t: "text", text: p.text }); return; }
    if (p.type === "data-preview") { out.push({ t: "preview", data: (p as any).data }); return; }
    if (p.type === "data-order") { out.push({ t: "order", data: (p as any).data }); return; }
    if (!isToolUIPart(p)) return;
    const tp = p as any, name = getToolName(p), last = out.at(-1);
    const step: Step = { id: tp.toolCallId ?? String(i), name, state: tp.state, input: tp.input, output: tp.output, errorText: tp.errorText };
    last?.t === "steps" ? last.steps.push(step) : out.push({ t: "steps", steps: [step] });
    if (name === "search_restaurants")
      for (const r of tp.output?.results ?? []) for (const d of (r.dishes ?? []).slice(0, 3)) if (r.restaurant.is_open !== false) picks.set(d.id, { ...d, restaurant: r.restaurant.name });
  });
  // A full menu replaces the search samples: every dish on it can be picked up.
  const menu = m.parts.findLast((p) => isToolUIPart(p) && getToolName(p) === "get_menu" && (p as any).output?.dishes) as any;
  if (menu) { picks.clear(); if (menu.output.restaurant.is_open !== false) for (const d of menu.output.dishes) if (!d.unsafe) picks.set(d.id, { ...d, restaurant: menu.output.restaurant.name }); }
  const acted = out.some((b) => b.t === "preview" || b.t === "order");
  // The bill goes last, next to the composer: it is the thing to act on.
  out.sort((a, b) => Number(a.t === "preview") - Number(b.t === "preview"));
  return { blocks: out, picks: acted ? [] : [...picks.values()].slice(0, menu ? undefined : 12), turn: (m.parts.find((p) => p.type === "data-turn") as any)?.data as { kind?: string; openBills?: string[] } | undefined };
}

function Message({ m, last, busy, isNew, store, say, change, locked, onReorder }: { m: UIMessage; last: boolean; busy: boolean; isNew: boolean; store: CartStore; say: (t: string) => void; change: () => void; locked: boolean; onReorder: (o: Order) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    if (isNew && m.role === "user") gsap.from(el.current!.firstElementChild, { y: 60, scale: 0.85, autoAlpha: 0, transformOrigin: "100% 100%", duration: secs(0.4), ease: "back.out(1.4)" });
  }, []);
  if (m.role === "user") {
    const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return <div ref={el} className="flex justify-end"><p className="max-w-[85%] rounded-3xl rounded-br-md bg-ink px-4 py-2.5 wrap-break-word whitespace-pre-wrap text-white">{text}</p></div>;
  }
  const { cart } = store;
  const { blocks, picks, turn } = layout(m);
  const active = last && !busy;
  const isOpen = (p: Preview) => active && (turn?.openBills?.includes(p.confirmation_id) ?? true);
  const open = blocks.flatMap((b) => (b.t === "preview" && isOpen(b.data) ? [b.data] : []));
  return (
    <div ref={el}>
      {blocks.map((b, i) =>
        b.t === "text" ? <div key={i} className="prose-chat my-2 max-w-[65ch]"><ReactMarkdown>{b.text}</ReactMarkdown></div>
        : b.t === "steps" ? <ToolTrace key={i} steps={b.steps} />
        : b.t === "preview" ? <PreviewCard key={i} p={b.data} active={isOpen(b.data)} several={open.length > 1} cart={cart} onSay={say} onChange={change} />
        : <LiveOrderCard key={i} initial={b.data} locked={locked} onReorder={onReorder} />)}
      {picks.length > 0 && !(last && busy) && <DishShelf picks={picks} store={store} busy={busy} fresh={active && isNew} onReview={active ? () => say("Show me the order preview") : undefined} />}
      {open.length > 1 && <button className="btn mt-1 bg-ink text-white hover:bg-ink/85" onClick={() => say(`Place ${open.length > 2 ? "all" : "both"} orders`)}>Place {open.length > 2 ? "all" : "both"}, ₹{open.reduce((s, p) => s + p.total, 0).toLocaleString("en-IN")}</button>}
      {active && turn?.kind === "which_order" && <div className="mt-3 flex flex-wrap gap-2">{platesOf(cart).map((p) => <button key={p.restaurant!.id} className="btn btn-rani" onClick={() => say(p.restaurant!.name)}>{p.restaurant!.name}</button>)}<button className="btn btn-line" onClick={() => say(platesOf(cart).length > 2 ? "all" : "both")}>{platesOf(cart).length > 2 ? "All" : "Both"}</button></div>}
      {active && turn?.kind === "high_value_recheck" && <div className="mt-3 flex flex-wrap gap-2"><button className="btn btn-rani" onClick={() => say("yes")}>Yes, place it</button><button className="btn btn-line" onClick={change}>Change something</button></div>}
    </div>
  );
}

/** The server explains a reached daily limit in its reply; anything else is a dropped connection. */
const limitNote = (e: Error) => { try { const x = JSON.parse(e.message).error; return x.code === "LIMIT_REACHED" ? (x.message as string) : null; } catch { return null; } };

export function Genie({ profile, conversationId, initialMessages, initialLimit }: { profile: Profile; conversationId: string; initialMessages: UIMessage[]; initialLimit: number | null }) {
  const wide = useWide();
  const store = useCart();
  const { cart, show: setCart, refresh: refreshCart } = store;
  const [limit, setLimit] = useState(initialLimit);
  const [input, setInput] = useState("");
  const [speak, setSpeak] = useState(false);
  const [sheet, setSheet] = useState<"plate" | "orders" | null>(null);
  const [old] = useState(() => new Set(initialMessages.map((m) => m.id)));
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const mic = useRef<HTMLButtonElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);

  const { messages, sendMessage, status, error } = useChat({
    id: conversationId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages, id }) => ({ body: { id, message: messages[messages.length - 1] } }),
    }),
    onData: (part) => {
      if (part.type === "data-cart") part.data ? setCart(part.data as Cart) : void refreshCart();
      if (part.type === "data-turn") setLimit((part.data as { limit?: number | null }).limit ?? null);
    },
    onFinish: ({ message }) => {
      void refreshCart();
      if (speak && "speechSynthesis" in window) {
        const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").replace(/[*#_`]/g, "");
        const u = new SpeechSynthesisUtterance(text.slice(0, 600));
        u.lang = "en-IN";
        speechSynthesis.speak(u);
      }
    },
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => { void refreshCart(); }, [refreshCart]);
  // Follow new content (streaming text, cards growing) only while the reader is already at the bottom.
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const ro = new ResizeObserver(() => { if (pinned.current) s.scrollTop = s.scrollHeight; });
    ro.observe(s.firstElementChild!);
    ro.observe(s);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const b = box.current;
    if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 140)}px`; }
  }, [input]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    pinned.current = true;
    setSheet(null);
    store.dismiss();
    voice.setNote(null);
    void sendMessage({ text: text.trim() });
    setInput("");
  };
  const change = () => { box.current?.focus(); };

  const voice = useVoice({
    onText: (text) => {
      // Anything waiting on a yes gets a look before it is sent, in case Genie misheard.
      const m = messages.at(-1);
      const confirming = m?.role === "assistant" && m.parts.some((p) => p.type === "data-preview" || (p.type === "data-turn" && ["high_value_recheck", "which_order"].includes((p as any).data?.kind)));
      if (!confirming && !input.trim() && !busy) return send(text);
      setInput((v) => (v.trim() ? `${v.trim()} ${text}` : text));
      if (confirming) voice.setNote("Check what Genie heard, then press send.");
      box.current?.focus();
    },
    // The ring follows your voice, so you can see that the microphone is picking you up.
    onLevel: (l) => { if (mic.current) gsap.to(mic.current.querySelectorAll(".ring"), { scale: (i) => 1 + l * (i ? 0.95 : 0.5), duration: secs(0.12), overwrite: true }); },
  });
  const listening = voice.state === "listening";
  async function newChat() {
    await j("/api/conversations", { method: "POST", body: "{}" });
    location.reload();
  }
  async function logout() {
    await j("/api/auth/logout", { method: "POST", body: "{}" });
    location.href = "/login";
  }

  const locked = busy || store.saving;
  async function reorder(o: Order) {
    const ok = await store.reorder(o);
    // Show the plate either way: it holds the dishes, or the reason they could not be added.
    setSheet(wide ? null : "plate");
    if (ok) pinned.current = false;
  }
  const panel = <CartPanel store={store} budget={limit !== null ? { amount: limit, fromChat: true } : { amount: profile.default_budget, fromChat: false }} busy={busy} onReorder={reorder} onReview={() => send("Show me the order preview")} />;
  const nav = "inline-flex items-center gap-1.5 rounded-full px-2 py-2.5 text-[15px] sm:px-2.5 font-semibold hover:bg-steel-soft";
  const last = messages.at(-1);
  const waiting = busy && !(last?.role === "assistant" && last.parts.some((p) => p.type === "text" && p.text.trim()));

  return (
    <div className="grid h-dvh grid-cols-1 lg:grid-cols-[minmax(0,1fr)_410px]">
      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Logo className="h-11 sm:h-14" />
            <div className="min-w-0">
            <h1 className="display text-[17px] whitespace-nowrap sm:text-xl">Twiggy Genie</h1>
            <p className="truncate text-sm text-ink-soft">{profile.allergens.length ? `Never ${profile.allergens.map(allergenName).join(", ")}` : "No allergens set"}, delivering in {profile.address?.city}</p>
            </div>
          </div>
          <nav className="flex shrink-0 items-center" aria-label="Main">
            <button onClick={() => { if (speak) speechSynthesis?.cancel(); setSpeak(!speak); }} aria-pressed={speak} aria-label="Read replies aloud" title="Read replies aloud" className={`${nav} ${speak ? "bg-haldi hover:bg-haldi" : ""}`}>{speak ? <SpeakerHigh size={20} weight="fill" /> : <SpeakerSlash size={20} />}</button>
            <button onClick={() => setSheet("orders")} className={nav} aria-label="Your orders"><ClockCounterClockwise size={20} /><span className="hidden sm:inline">Orders</span></button>
            <button onClick={newChat} className={nav} aria-label="New chat"><NotePencil size={20} /><span className="hidden sm:inline">New chat</span></button>
            <Link href="/profile" className={nav} aria-label="Profile"><UserCircle size={20} /><span className="hidden sm:inline">Profile</span></Link>
            <button onClick={logout} className={`${nav} max-sm:hidden`} aria-label="Log out"><SignOut size={20} /><span className="hidden xl:inline">Log out</span></button>
          </nav>
        </header>

        <div ref={scroller} onScroll={(e) => {
          // Only an upward scroll unpins. A big gap alone may just be new content that arrived before we followed it.
          const s = e.currentTarget, near = s.scrollHeight - s.scrollTop - s.clientHeight < 80;
          if (near) pinned.current = true;
          else if (s.scrollTop < lastTop.current) pinned.current = false;
          lastTop.current = s.scrollTop;
        }} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 sm:px-8">
          <div className="flex min-h-full max-w-3xl flex-col gap-5 pt-2 pb-6">
            {messages.length === 0 && <Craving name={profile.name.split(" ")[0]!} onAsk={send} />}
            {messages.map((m) => <Message key={m.id} m={m} last={m === last} busy={busy} isNew={!old.has(m.id)} store={store} say={send} change={change} locked={locked} onReorder={reorder} />)}
            {waiting && <Steam />}
            {error && <p role="alert" className="font-medium text-rani-dark">{limitNote(error) ?? "Genie lost the connection. Send your message again."}</p>}
          </div>
        </div>

        {!wide && !sheet && store.error && <p role="alert" className="px-4 pb-2 font-medium text-rani-dark sm:px-8">{store.error}</p>}
        {!wide && !sheet && store.notice && <div className="px-4 pb-2"><NoticeBar key={store.notice.id} notice={store.notice} store={store} locked={locked} /></div>}
        {!wide && !!cart?.items.length && (
          <button onClick={() => setSheet("plate")} className="flex items-center justify-between bg-haldi px-5 py-3 text-left font-semibold">
            <span>{platesOf(cart).reduce((s, p) => s + p.item_count, 0)} on your plate{cart.other_orders.length > 0 && `, ${platesOf(cart).length} orders`}</span><span className="flex items-center gap-3"><Rupees value={platesOf(cart).reduce((s, p) => s + p.total, 0)} /><span className="underline decoration-2 underline-offset-4">View</span></span>
          </button>
        )}
        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="px-4 pt-2 pb-4 sm:px-8 sm:pb-6">
          <p role="status" className={voice.note ? "mb-2 max-w-3xl" : "sr-only"}>{voice.note}</p>
          <div className="flex max-w-3xl items-end gap-2 rounded-[28px] border-2 border-ink bg-white p-1.5 focus-within:border-rani">
            <button ref={mic} type="button" onClick={listening ? voice.stop : voice.start} disabled={!listening && (busy || voice.state !== "idle")} aria-pressed={listening} aria-label={listening ? "Stop and use what I said" : "Speak your order"} title={listening ? "Tap when you're done" : "Speak your order"} className={`relative grid size-11 shrink-0 place-items-center rounded-full ${listening ? "bg-rani text-white" : "hover:bg-steel-soft"}`}>
              {listening && [0, 1].map((i) => <span key={i} className="ring absolute inset-0 rounded-full bg-rani/20" />)}
              {listening ? <Stop size={20} weight="fill" className="relative" /> : <Microphone size={22} />}
            </button>
            <textarea ref={box} rows={1} value={input} maxLength={2000} aria-label="Message Genie" onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }}
              placeholder={listening ? "Listening. Tap the button when you're done" : voice.state === "writing" ? "Writing down what you said…" : voice.state === "starting" ? "Waiting for your microphone…" : "Tell Genie what you want"} className="max-h-36 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 leading-7 outline-none placeholder:text-ink-soft" />
            <button disabled={busy || !input.trim()} aria-label="Send" className="btn btn-rani size-11 shrink-0 p-0!"><ArrowUp size={22} weight="bold" /></button>
          </div>
        </form>
      </section>
      {wide ? <aside aria-label="Your plate" className="min-h-0 overflow-y-auto bg-haldi p-7">{panel}</aside> : sheet === "plate" && <Sheet key="plate" label="Your plate" onClose={() => setSheet(null)}>{panel}</Sheet>}
      {sheet === "orders" && <Sheet key="orders" label="Your orders" onClose={() => setSheet(null)}><PastOrders locked={locked} onReorder={reorder} /></Sheet>}
    </div>
  );
}
