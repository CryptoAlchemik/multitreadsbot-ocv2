import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { MediaDownloadAdapter, McpCallTool, McpTextContent, McpToolResult } from "./mcp-media.js";
import { config } from "../config.js";
import path from "node:path";
import { pathToFileURL } from "node:url";

export class InvalidMcpDownloadRootError extends Error {
  readonly name = "InvalidMcpDownloadRootError";

  constructor(readonly downloadRoot: string) {
    super("MCP Telegram download root must be named downloads");
  }
}

export function mcpTelegramClient(downloadRoot: string): Client {
  if (path.basename(downloadRoot) !== "downloads") throw new InvalidMcpDownloadRootError(downloadRoot);
  const client = new Client({ name: "transcribe-media", version: "1.0.0" }, { capabilities: { roots: {} } });
  client.setRequestHandler(ListRootsRequestSchema, async () => ({
    roots: [{ uri: pathToFileURL(path.dirname(downloadRoot)).href, name: "mcp-telegram" }],
  }));
  return client;
}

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
  const legacyInput = input.type === "object"
    && Array.isArray(input.required)
    && input.required.length === 2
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
  const chatId = isRecord(inputProperties) ? inputProperties.chat_id : undefined;
  const resultProperty = isRecord(outputProperties) ? outputProperties.result : undefined;
  const chatIdType = isRecord(chatId) ? chatId.type : undefined;
  const chatInput = input.type === "object"
    && Array.isArray(input.required)
    && input.required.length === 2
    && input.required.includes("chat_id")
    && input.required.includes("message_id")
    && isRecord(inputProperties)
    && isRecord(inputProperties.message_id)
    && inputProperties.message_id.type === "integer"
    && ((chatIdType === "integer") || (chatIdType === "string") || (isRecord(chatId) && Array.isArray(chatId.anyOf) && chatId.anyOf.length === 2 && chatId.anyOf.some((part) => isRecord(part) && part.type === "integer") && chatId.anyOf.some((part) => isRecord(part) && part.type === "string")))
    && output.type === "object"
    && Array.isArray(output.required)
    && output.required.includes("result")
    && isRecord(resultProperty)
    && resultProperty.type === "string";
  return legacyInput || chatInput;
}

export function discoverMediaDownloadAdapter(tools: readonly unknown[]): MediaDownloadAdapter {
  const names = tools.filter(isRecord).flatMap((tool) => typeof tool.name === "string" ? [tool.name] : []);
  if (names.includes("media_download_start") && names.includes("media_download_status")) return { kind: "legacy" };
  const syncTools = tools.filter(isRecord).filter((tool) => tool.name === "download_media");
  if (syncTools.length === 1 && syncTools.every(supportsSyncSchema)) return { kind: "sync" };
  throw new UnsupportedMediaDownloadContractError();
}

const mediaAdapterByEndpoint = new Map<string, Promise<MediaDownloadAdapter>>();

async function discoverMediaDownloadAdapterOnEndpoint(endpoint: string, downloadRoot: string): Promise<MediaDownloadAdapter> {
  const client = mcpTelegramClient(downloadRoot);
  const transport = new StreamableHTTPClientTransport(isLocalEndpoint(endpoint));
  try {
    await client.connect(transport);
    const { tools } = await client.listTools({});
    return discoverMediaDownloadAdapter(tools);
  } finally {
    await client.close();
  }
}

/** Selects the adapter once per endpoint; a failed selection or connection is not reused. */
export function discoverMediaDownloadAdapterFromEndpoint(endpoint = config.transcribe.mcpTelegramUrl, downloadRoot = config.transcribe.mcpDownloadRoot): Promise<MediaDownloadAdapter> {
  const cached = mediaAdapterByEndpoint.get(endpoint);
  if (cached) return cached;
  const discovery: Promise<MediaDownloadAdapter> = discoverMediaDownloadAdapterOnEndpoint(endpoint, downloadRoot).catch((error: unknown) => {
    if (mediaAdapterByEndpoint.get(endpoint) === discovery) mediaAdapterByEndpoint.delete(endpoint);
    throw error;
  });
  mediaAdapterByEndpoint.set(endpoint, discovery);
  return discovery;
}

function advertisesConfirmedLargeMedia(tool: { readonly _meta?: Record<string, unknown> }): boolean {
  const metadata: unknown = tool._meta?.[LARGE_MEDIA_CAPABILITY_KEY];
  if (typeof metadata !== "object" || metadata === null) return false;
  return "schema_version" in metadata && metadata.schema_version === LARGE_MEDIA_CAPABILITY.schema_version
    && "confirmed_large_max_bytes" in metadata
    && metadata.confirmed_large_max_bytes === LARGE_MEDIA_CAPABILITY.confirmed_large_max_bytes;
}

export async function supportsConfirmedLargeMedia(endpoint = config.transcribe.mcpTelegramUrl, downloadRoot = config.transcribe.mcpDownloadRoot): Promise<boolean> {
  const client = mcpTelegramClient(downloadRoot);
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

function requestsConfirmedLargeMedia(request: Parameters<McpCallTool>[0]): boolean {
  return request.name === "media_download_start" && "confirmed_large_media" in request.arguments && request.arguments.confirmed_large_media === true;
}

async function largeMediaSupportedBy(client: Client): Promise<boolean> {
  const { tools } = await client.listTools({});
  const startTool = tools.find((tool) => tool.name === "media_download_start");
  return startTool ? advertisesConfirmedLargeMedia(startTool) : false;
}

/** Calls the shared local MCP server; it never starts a second Telegram session. */
export async function callMcpTelegramTool(
  request: Parameters<McpCallTool>[0],
  endpoint = config.transcribe.mcpTelegramUrl,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<McpToolResult> {
  const url = isLocalEndpoint(endpoint);
  const client = mcpTelegramClient(config.transcribe.mcpDownloadRoot);
  const transport = new StreamableHTTPClientTransport(url);
  const closeTransportOnAbort = (): void => { void transport.close(); };
  try {
    await client.connect(transport);
    options.signal?.throwIfAborted();
    const largeMediaSupported = await largeMediaSupportedBy(client);
    if (requestsConfirmedLargeMedia(request) && !largeMediaSupported) {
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
  const client = mcpTelegramClient(config.transcribe.mcpDownloadRoot);
  const transport = new StreamableHTTPClientTransport(url);
  const closeTransportOnAbort = (): void => { void transport.close(); };
  const observedDiscovery = mediaAdapterByEndpoint.get(endpoint);
  const forgetObservedDiscovery = (error: unknown): never => {
    if (mediaAdapterByEndpoint.get(endpoint) === observedDiscovery) mediaAdapterByEndpoint.delete(endpoint);
    throw error;
  };
  try {
    await client.connect(transport).catch(forgetObservedDiscovery);
    options.signal?.throwIfAborted();
    if (requestsConfirmedLargeMedia(request) && !await largeMediaSupportedBy(client)) {
      throw new Error("MCP Telegram does not advertise large media confirmation support");
    }
    options.signal?.addEventListener("abort", closeTransportOnAbort, { once: true });
    const result = await client.callTool(request, undefined, {
      signal: options.signal,
      timeout: options.timeoutMs,
      maxTotalTimeout: options.timeoutMs,
    }).catch(forgetObservedDiscovery);
    const content: McpTextContent[] = Array.isArray(result.content)
      ? result.content.flatMap((item) => item.type === "text" ? [{ type: "text" as const, text: item.text }] : [])
      : [];
    if (result.isError === true && mediaAdapterByEndpoint.get(endpoint) === observedDiscovery) mediaAdapterByEndpoint.delete(endpoint);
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
