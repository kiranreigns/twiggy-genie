import { cookies } from "next/headers";
import { createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";
import { GenieSession, initialState, type GenieState } from "@twiggy/agent";
import { api, API_URL } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Conversation = { id: string; state: { genie?: GenieState }; messages: UIMessage[] };

export async function POST(req: Request) {
  const cookie = (await cookies()).toString();
  const body = (await req.json().catch(() => null)) as { id?: string; message?: UIMessage } | null;
  if (!body?.id || !body.message || body.message.role !== "user") return Response.json({ error: "bad request" }, { status: 400 });
  const text = body.message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join(" ")
    .trim()
    .slice(0, 2000);
  if (!text) return Response.json({ error: "empty message" }, { status: 400 });

  // History and agent state are loaded server-side; the client only sends its newest message.
  const conv = await api<Conversation>(`/api/conversations/${encodeURIComponent(body.id)}`, { cookie });
  if (conv.status === 401) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (conv.status !== 200) return Response.json({ error: "conversation not found" }, { status: 404 });
  const tok = await api<{ token: string; error?: { message: string } }>("/api/auth/agent-token", { method: "POST", cookie, body: "{}" });
  if (tok.status === 429) return Response.json(tok.data, { status: 429 });
  if (tok.status !== 200) return Response.json({ error: "unauthorized" }, { status: 401 });

  const userMessage: UIMessage = { id: body.message.id, role: "user", parts: [{ type: "text", text }] };
  const originalMessages = [...conv.data.messages, userMessage];
  let session: GenieSession | null = null;

  const stream = createUIMessageStream({
    originalMessages,
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      session = await GenieSession.create(
        { mcpUrl: `${API_URL}/mcp`, token: tok.data.token, conversationId: conv.data.id },
        conv.data.state.genie ?? initialState(),
      );
      const r = await session.turn(text, writer);
      writer.write({ type: "data-turn", id: `turn-${session.state.turn}`, data: { kind: r.kind, openBills: session.state.pendings?.map((p) => p.confirmation_id) ?? [], limit: session.state.constraints.max_total ?? null, latencyMs: r.latencyMs, tokens: r.usage, toolCalls: r.toolCalls.length } });
      writer.write({ type: "finish" });
    },
    onError: (e) => {
      console.error("genie turn failed", e);
      return "Sorry, something went wrong on my side. Please try again.";
    },
    onEnd: async ({ messages }) => {
      const s = session as GenieSession | null;
      try {
        await api(`/api/conversations/${conv.data.id}`, {
          method: "PUT",
          cookie,
          body: JSON.stringify({ state: { genie: s?.state ?? conv.data.state.genie ?? initialState() }, messages }),
        });
      } finally {
        await s?.close();
      }
    },
  });
  return createUIMessageStreamResponse({ stream });
}
