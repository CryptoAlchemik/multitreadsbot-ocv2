import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { MediaDownloadAdapter, McpCallTool, McpTextContent, McpToolResult } from "./mcp-media.js";
import { config } from "../config.js";

function isLocalEndpoint(endpoint: string): URL {
  const url = new URL(endpoint);
  if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "::1" && url.hostname !== "localhost")) {
    throw new Error("MCP Telegram media endpoint must be a local shared endpoint");
  }
  return url;
}

const LARGE_MEDIA_CAPABILITY_KEY = "mcp-telegram/media-download-capabilities";
const LARGE_MEDIA_CAPABILITY = { schema_version: 1, confirmed_large_max_bytes: 1073741824 } as const;

export class UnsupportedMediaDownloadContractError extends Error {
  readonly name = "UnsupportedMediaDownloadContractError";
  constructor() {
    super("MCP Telegram has an unsupported media download contract");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function supportsSyncSchema(tool: unknown): boolean {
  if (!isRecord(tool) || !isRecord(tool.inputSchema) || !isRecord(tool.outputSchema)) return false;
  const input = tool.inputSchema;
  const output = tool.outputSchema;
  const inputProperties = input.properties;
  const outputProperties = output.properties;
  return input.type === "object"
    && Array.isArray(input.required)
    && input.required.includes("entity")
    && input.required.includes("message_id")
    && isRecord(inputProperties)
    && isRecord(inputProperties.entity)
    && inputProperties.entity.type === "string"
    && isRecord(inputProperties.message_id)
    && inputProperties.message_id.type === "integer"
    && output.type === "object"
    && Array.isArray(output.required)
    && output.required.includes("path")
    && isRecord(outputProperties)
    && isRecord(outputProperties.path)
    && outputProperties.path.type === "string";
}

export function discoverMediaDownloadAdapter(tools: readonly unknown[]): MediaDownloadAdapter {
  const names = tools.filter(isRecord).flatMap((tool) => typeof tool.name === "string" ? [tool.name] : []);
  if (names.includes("media_download_start") && names.includes("media_download_status")) return { kind: "legacy" };
  if (tools.some((tool) => isRecord(tool) && tool.name === "download_media" && supportsSyncSchema(tool))) return { kind: "sync" };
  throw new UnsupportedMediaDownloadContractError();
}

export async function discoverMediaDownloadAdapterFromEndpoint(endpoint = config.transcribe.mcpTelegramUrl): Promise<MediaDownloadAdapter> {
  const client = new Client({ name: "transcribe-media", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(isLocalEndpoint(endpoint));
  try {
    await client.connect(transport);
    const { tools } = await client.listTools({});
    return discoverMediaDownloadAdapter(tools);
  } finally {
    await client.close();
  }
}

function advertisesConfirmedLargeMedia(tool: { readonly _meta?: Record<string, unknown> }): boolean {
  const metadata: unknown = tool._meta?.[LARGE_MEDIA_CAPABILITY_KEY];
  if (typeof metadata !== "object" || metadata === null) return false;
  return "schema_version" in metadata && metadata.schema_version === LARGE_MEDIA_CAPABILITY.schema_version
    && "confirmed_large_max_bytes" in metadata
    && metadata.confirmed_large_max_bytes === LARGE_MEDIA_CAPABILITY.confirmed_large_max_bytes;
}

export async function supportsConfirmedLargeMedia(endpoint = config.transcribe.mcpTelegramUrl): Promise<boolean> {
  const client = new Client({ name: "transcribe-media", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(isLocalEndpoint(endpoint));
  try {
    await client.connect(transport);
    const { tools } = await client.listTools({});
    const startTool = tools.find((tool) => tool.name === "media_download_start");
    return startTool ? advertisesConfirmedLargeMedia(startTool) : false;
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
    const largeMediaSupported = startTool ? advertisesConfirmedLargeMedia(startTool) : false;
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
      ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
    };
  } finally {
    options.signal?.removeEventListener("abort", closeTransportOnAbort);
    await client.close();
  }
}

export async function callMcpTelegramMediaTool(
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
    options.signal?.addEventListener("abort", closeTransportOnAbort, { once: true });
    const result = await client.callTool(request, undefined, {
      signal: options.signal,
      timeout: options.timeoutMs,
      maxTotalTimeout: options.timeoutMs,
    });
    const content: McpTextContent[] = Array.isArray(result.content)
      ? result.content.flatMap((item) => item.type === "text" ? [{ type: "text" as const, text: item.text }] : [])
      : [];
    return {
      isError: result.isError === true,
      content,
      ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
    };
  } finally {
    options.signal?.removeEventListener("abort", closeTransportOnAbort);
    await client.close();
  }
}
