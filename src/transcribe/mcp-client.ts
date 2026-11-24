import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpCallTool, McpTextContent, McpToolResult } from "./mcp-media.js";
import { config } from "../config.js";

function isLocalEndpoint(endpoint: string): URL {
  const url = new URL(endpoint);
  if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "::1" && url.hostname !== "localhost")) {
    throw new Error("MCP Telegram media endpoint must be a local shared endpoint");
  }
  return url;
}

function advertisesConfirmedLargeMedia(inputSchema: { readonly properties?: Record<string, object> }): boolean {
  const property = inputSchema.properties?.confirmed_large_media;
  return typeof property === "object" && property !== null && "type" in property && property.type === "boolean"
    && "description" in property && typeof property.description === "string"
    && property.description.includes("maxMediaBytes=1073741824");
}

export async function supportsConfirmedLargeMedia(endpoint = config.transcribe.mcpTelegramUrl): Promise<boolean> {
  const client = new Client({ name: "transcribe-media", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(isLocalEndpoint(endpoint));
  try {
    await client.connect(transport);
    const { tools } = await client.listTools({});
    const startTool = tools.find((tool) => tool.name === "media_download_start");
    return startTool ? advertisesConfirmedLargeMedia(startTool.inputSchema) : false;
  } finally {
    await client.close();
  }
}

/** Calls the shared local MCP server; it never starts a second Telegram session. */
export async function callMcpTelegramTool(
  request: Parameters<McpCallTool>[0],
  endpoint = config.transcribe.mcpTelegramUrl,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<McpToolResult> {
  const url = isLocalEndpoint(endpoint);
  const client = new Client({ name: "transcribe-media", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(url);
  const closeTransportOnAbort = (): void => { void transport.close(); };
  try {
    await client.connect(transport);
    options.signal?.throwIfAborted();
    const tools = await client.listTools({});
    const startTool = tools.tools.find((tool) => tool.name === "media_download_start");
    const largeMediaSupported = startTool ? advertisesConfirmedLargeMedia(startTool.inputSchema) : false;
    const requestsLargeMedia = request.name === "media_download_start" && "confirmed_large_media" in request.arguments && request.arguments.confirmed_large_media === true;
    if (requestsLargeMedia && !largeMediaSupported) {
      throw new Error("MCP Telegram does not advertise large media confirmation support");
    }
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
      largeMediaSupported,
    };
  } finally {
    options.signal?.removeEventListener("abort", closeTransportOnAbort);
    await client.close();
  }
}
