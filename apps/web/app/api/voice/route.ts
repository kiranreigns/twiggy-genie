import { openai } from "@ai-sdk/openai";
import { transcribe } from "ai";
import { cookies } from "next/headers";
import { api } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const MAX_BYTES = 3 * 1024 * 1024; // about 30 s of browser audio, with room to spare

/** Turns a short recording into text. It never sends or orders anything: the browser decides what to do with the text. */
export async function POST(req: Request) {
  // Also counts towards the daily limit, like a chat message.
  const me = await api<{ error?: { message: string } }>("/api/auth/agent-token", { method: "POST", cookie: (await cookies()).toString(), body: "{}" });
  if (me.status === 429) return Response.json(me.data, { status: 429 });
  if (me.status !== 200) return Response.json({ error: { message: "Log in again to use voice." } }, { status: 401 });
  if (!req.headers.get("content-type")?.startsWith("audio/")) return Response.json({ error: { message: "Expected audio." } }, { status: 415 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: { message: "That recording is too long." } }, { status: 413 });
  const audio = new Uint8Array(await req.arrayBuffer());
  if (!audio.length || audio.length > MAX_BYTES) return Response.json({ error: { message: "That recording is empty or too long." } }, { status: 413 });
  try {
    const { text } = await transcribe({
      model: openai.transcription(process.env.OPENAI_TRANSCRIBE_MODEL ?? "gpt-4o-mini-transcribe"),
      audio,
      maxRetries: 1,
      abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]),
      providerOptions: { openai: { prompt: "A food order in Indian English or Hinglish, written in Latin script. Prices are in rupees." } },
    });
    return Response.json({ text: text.trim() });
  } catch (e) {
    if ((e as Error).name === "AI_NoTranscriptGeneratedError") return Response.json({ text: "" });
    console.error("transcription failed", e);
    return Response.json({ error: { message: "Voice isn't working right now. Type your order instead." } }, { status: 502 });
  }
}
