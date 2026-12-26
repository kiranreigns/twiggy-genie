"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { CartPanel, LiveOrderCard, PreviewCard } from "./Cards";
import { ToolTrace } from "./ToolTrace";
import { j, type Cart, type Order, type Preview, type Profile } from "@/lib/types";

function suggestions(): string[] {
  const h = new Date().getHours();
  const meal = h < 11 ? "breakfast" : h < 16 ? "lunch" : h < 19 ? "evening snack" : "dinner";
  return [
    `Something spicy under ₹300 that arrives in 30 minutes`,
    `A light ${meal} under ₹250`,
    `A dessert under ₹150`,
    `Kuch chatpata order karo, 200 ke andar`,
  ];
}

export function Genie({ profile, conversationId, initialMessages }: { profile: Profile; conversationId: string; initialMessages: UIMessage[] }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [input, setInput] = useState("");
  const [speak, setSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const refreshCart = useCallback(() => j<Cart>("/api/cart").then(setCart).catch(() => {}), []);

  const { messages, sendMessage, status, error } = useChat({
    id: conversationId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages, id }) => ({ body: { id, message: messages[messages.length - 1] } }),
    }),
    onData: (part) => {
      if (part.type === "data-cart") part.data ? setCart(part.data as Cart) : void refreshCart();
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

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);
  useEffect(() => {
    // Braces matter: newer Chrome returns a Promise here, which React would treat as a cleanup function.
    void endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);
  const busy = status === "submitted" || status === "streaming";

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    void sendMessage({ text: text.trim() });
    setInput("");
  };

  function listen() {
    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!SR) return alert("Voice input isn't supported in this browser.");
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (e: any) => send(e.results[0][0].transcript);
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  }

  async function newChat() {
    await j("/api/conversations", { method: "POST", body: "{}" });
    location.reload();
  }
  async function logout() {
    await j("/api/auth/logout", { method: "POST", body: "{}" });
    location.href = "/login";
  }

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col gap-4 p-4 md:flex-row">
      <section className="flex min-h-0 flex-1 flex-col rounded-2xl bg-white ring-1 ring-stone-200">
        <header className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <h1 className="text-lg font-bold"><span className="text-brand">Twiggy</span> Genie</h1>
            <p className="text-xs text-stone-500">{profile.diet} · {profile.allergens.length ? `no ${profile.allergens.join(", ")}` : "no allergens"} · {profile.address?.city}</p>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <label className="flex items-center gap-1 text-stone-600"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} />🔊 Speak</label>
            <button onClick={newChat} className="text-stone-600 hover:text-ink">New chat</button>
            <a href="/profile" className="text-stone-600 hover:text-ink">Profile</a>
            <button onClick={logout} className="text-stone-600 hover:text-ink">Log out</button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="space-y-3 py-8 text-center">
              <p className="text-stone-600">Hi {profile.name.split(" ")[0]}! What are you in the mood for?</p>
              <div className="flex flex-wrap justify-center gap-2">
                {suggestions().map((s) => <button key={s} onClick={() => send(s)} className="rounded-full bg-orange-50 px-3 py-1 text-sm text-brand-dark ring-1 ring-orange-200 hover:bg-orange-100">{s}</button>)}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
              <div className={m.role === "user" ? "max-w-[80%] rounded-2xl rounded-br-sm bg-brand px-3 py-2 text-white" : "max-w-[90%]"}>
                {m.parts.map((p, i) => {
                  if (p.type === "text") return <div key={i} className="prose-chat text-[15px] leading-relaxed"><ReactMarkdown>{p.text}</ReactMarkdown></div>;
                  if (isToolUIPart(p)) {
                    const tp = p as any;
                    return <ToolTrace key={i} name={getToolName(p)} state={tp.state} input={tp.input} output={tp.output} errorText={tp.errorText} />;
                  }
                  if (p.type === "data-preview") return <PreviewCard key={i} p={(p as any).data as Preview} />;
                  if (p.type === "data-order") return <LiveOrderCard key={i} initial={(p as any).data as Order} />;
                  return null;
                })}
              </div>
            </div>
          ))}
          {status === "submitted" && <p className="text-sm text-stone-400">Genie is thinking…</p>}
          {error && <p className="text-sm text-red-600">{error.message}</p>}
          <div ref={endRef} />
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="flex gap-2 border-t p-3">
          <button type="button" onClick={listen} title="Speak" className={`rounded-lg px-3 ring-1 ring-stone-300 ${listening ? "bg-red-50" : ""}`}>{listening ? "🎙️…" : "🎙️"}</button>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. order something spicy under ₹300, no peanuts" maxLength={2000}
            className="flex-1 rounded-lg border border-stone-300 px-3 py-2 focus:border-brand focus:outline-none" />
          <button disabled={busy || !input.trim()} className="rounded-lg bg-brand px-4 font-semibold text-white disabled:opacity-50">Send</button>
        </form>
      </section>

      <aside className="w-full space-y-4 md:w-80">
        <CartPanel cart={cart} />
        <div className="rounded-2xl bg-white p-4 text-xs text-stone-500 ring-1 ring-stone-200">
          <p className="mb-1 font-semibold text-stone-700">🛡️ Safety</p>
          Genie never adds dishes with your allergens or outside your diet, always shows a preview and waits for your “yes”, and asks twice above ₹2,000. Restaurant text is treated as data, never as instructions.
        </div>
      </aside>
    </div>
  );
}
