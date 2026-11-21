import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpCallTool, McpTextContent, McpToolResult } from "./mcp-media.js";
import { config } from "../config.js";

/** Calls the shared local MCP server; it never starts a second Telegram session. */
export async function callMcpTelegramTool(
  request: Parameters<McpCallTool>[0],
  endpoint = config.transcribe.mcpTelegramUrl,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<McpToolResult> {
  const url = new URL(endpoint);
  if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "::1" && url.hostname !== "localhost")) {
    throw new Error("MCP Telegram media endpoint must be a local shared endpoint");
  }
  const client = new Client({ name: "transcribe-media", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(url);
  const closeTransportOnAbort = (): void => { void transport.close(); };
  try {
    await client.connect(transport);
    options.signal?.throwIfAborted();
    options.signal?.addEventListener("abort", closeTransportOnAbort, { once: true });
    const toolCall = client.callTool(request, undefined, {
      signal: options.signal,
      timeout: options.timeoutMs,
      maxTotalTimeout: options.timeoutMs,
    });
    const result = await toolCall;
    const content: McpTextContent[] = Array.isArray(result.content)
      ? result.content.flatMap((item) => item.type === "text" ? [{ type: "text" as const, text: item.text }] : [])
      : [];
    return {
      isError: result.isError === true,
      content,
    };
  } finally {
    options.signal?.removeEventListener("abort", closeTransportOnAbort);
    await client.close();
  }
}
