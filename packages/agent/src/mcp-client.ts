import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type McpCallResult = { ok: true; data: any } | { ok: false; error: { code: string; message: string; [k: string]: unknown } };

/** Thin wrapper over the official MCP client, talking to Twiggy's /mcp with the user's bearer token. */
export class TwiggyMcp {
  private constructor(private client: Client, public tools: McpTool[]) {}

  static async connect(mcpUrl: string, token: string): Promise<TwiggyMcp> {
    const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const { tools } = await client.listTools();
    return new TwiggyMcp(client, tools as McpTool[]);
  }

  async call(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    try {
      const r = (await this.client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
      if (r.isError) {
        const text = r.content?.find((c) => c.type === "text")?.text ?? "";
        try {
          return { ok: false, error: JSON.parse(text).error };
        } catch {
          return { ok: false, error: { code: "INVALID_INPUT", message: text.slice(0, 500) } };
        }
      }
      return { ok: true, data: r.structuredContent };
    } catch (e) {
      return { ok: false, error: { code: "TRANSPORT", message: e instanceof Error ? e.message : String(e) } };
    }
  }

  async close() {
    await this.client.close().catch(() => {});
  }
}
