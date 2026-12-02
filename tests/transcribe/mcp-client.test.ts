import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, vi } from "vitest";
import { describe, expect, it } from "vitest";
import { callMcpTelegramMediaTool, callMcpTelegramTool, discoverMediaDownloadAdapter, discoverMediaDownloadAdapterFromEndpoint, mcpTelegramClient, supportsConfirmedLargeMedia } from "../../src/transcribe/mcp-client.js";

vi.mock("../../src/config.js", () => ({
  config: {
    server: { logLevel: "info" },
    opencode: { apiUrl: "http://localhost:4096", username: "", password: "" },
    transcribe: {
      mcpTelegramUrl: "http://127.0.0.1:8092/mcp",
      mcpDownloadRoot: "/isolated/mcp-telegram/downloads",
    },
  },
}));

afterEach(() => vi.useRealTimers());

describe("callMcpTelegramTool HTTP integration", () => {
  const downloadRoot = process.env.MCP_TELEGRAM_DOWNLOAD_ROOT;

  beforeEach(() => {
    if (downloadRoot) {
      vi.stubEnv("MCP_TELEGRAM_DOWNLOAD_ROOT", downloadRoot);
    }
  });

  it("advertises roots and returns the parent of the configured downloads directory", async () => {
    const requests: { readonly method: string; readonly params?: { readonly capabilities?: { readonly roots?: unknown } } }[] = [];
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string; readonly params?: { readonly method?: string } } = JSON.parse(body);
        requests.push(rpc);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list" ? { tools: [] } : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(discoverMediaDownloadAdapterFromEndpoint(`http://127.0.0.1:${address.port}/mcp`, "/var/opt/.mcp/mcp-telegram/downloads"))
        .rejects.toThrow("unsupported media download contract");
      expect(requests[0]).toMatchObject({ method: "initialize", params: { capabilities: { roots: {} } } });
      expect(mcpTelegramClient("/var/opt/.mcp/mcp-telegram/downloads")).toBeInstanceOf(Client);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("rejects a download root whose name cannot map to the server's downloads directory", async () => {
    expect(() => mcpTelegramClient("/var/opt/custom-root"))
      .toThrow("MCP Telegram download root must be named downloads");
  });

  it("prefers the complete legacy pair over a recognized synchronous tool", async () => {
    const adapter = discoverMediaDownloadAdapter([
      { name: "media_download_start" },
      { name: "media_download_status" },
      { name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } },
    ]);
    expect(adapter).toEqual({ kind: "legacy" });
  });

  it("recognizes only the documented synchronous schema", async () => {
    const adapter = discoverMediaDownloadAdapter([
      { name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } },
    ]);
    expect(adapter).toEqual({ kind: "sync" });
  });

  it("recognizes chigwell's chat_id and metadata-result contract", () => {
    expect(discoverMediaDownloadAdapter([{ name: "download_media", inputSchema: { type: "object", required: ["chat_id", "message_id"], properties: { chat_id: { anyOf: [{ type: "integer" }, { type: "string" }] }, message_id: { type: "integer" }, include_metadata: { type: "boolean" } } }, outputSchema: { type: "object", required: ["result"], properties: { result: { type: "string" } } } }])).toEqual({ kind: "sync" });
  });

  it("rejects incomplete or mistyped synchronous schemas", async () => {
    expect(() => discoverMediaDownloadAdapter([{ name: "download_media", inputSchema: { type: "object", required: ["entity"], properties: { entity: { type: "string" }, message_id: { type: "number" } } }, outputSchema: { type: "object", properties: { path: { type: "string" } } } }])).toThrow("unsupported media download contract");
  });

  it("rejects a name-only synchronous tool", async () => {
    expect(() => discoverMediaDownloadAdapter([{ name: "download_media" }])).toThrow("unsupported media download contract");
  });

  it("rejects a synchronous schema that requires a field beyond entity and message_id", async () => {
    expect(() => discoverMediaDownloadAdapter([{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id", "chat_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" }, chat_id: { type: "string" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }])).toThrow("unsupported media download contract");
  });

  it("accepts optional synchronous input fields beyond entity and message_id", async () => {
    const adapter = discoverMediaDownloadAdapter([{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" }, chat_id: { type: "string" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }]);
    expect(adapter).toEqual({ kind: "sync" });
  });

  it("rejects ambiguous duplicate synchronous download tools", async () => {
    const syncTool = { name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } };
    expect(() => discoverMediaDownloadAdapter([syncTool, syncTool])).toThrow("unsupported media download contract");
  });

  it("does not treat one legacy tool as a complete adapter", async () => {
    expect(() => discoverMediaDownloadAdapter([{ name: "media_download_start" }])).toThrow("unsupported media download contract");
  });

  it("discovers the synchronous adapter from a live MCP server and never falls back to legacy calls", async () => {
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(discoverMediaDownloadAdapterFromEndpoint(`http://127.0.0.1:${address.port}/mcp`)).resolves.toEqual({ kind: "sync" });
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("discovers 1 GiB support only from the versioned maximum-size contract", async () => {
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", _meta: { "mcp-telegram/media-download-capabilities": { schema_version: 1, confirmed_large_max_bytes: 1073741824 } }, inputSchema: { type: "object", properties: {} } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(supportsConfirmedLargeMedia(`http://127.0.0.1:${address.port}/mcp`)).resolves.toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it.each([
    ["missing metadata", {}],
    ["malformed metadata", { _meta: { "mcp-telegram/media-download-capabilities": { schema_version: 1, confirmed_large_max_bytes: "1073741824" } } }],
    ["old schema version", { _meta: { "mcp-telegram/media-download-capabilities": { schema_version: 0, confirmed_large_max_bytes: 1073741824 } } }],
    ["prose-only old server", { description: "maxMediaBytes=1073741824" }],
  ])("fails closed for %s", async (_label, fields) => {
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", ...fields, inputSchema: { type: "object", properties: { confirmed_large_media: { type: "boolean", description: "maxMediaBytes=1073741824" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(supportsConfirmedLargeMedia(`http://127.0.0.1:${address.port}/mcp`)).resolves.toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("advertises large media only when the start tool schema supports the contract field", async () => {
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1.0.0" } }
          : rpc.method === "notifications/initialized"
            ? {}
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", _meta: { "mcp-telegram/media-download-capabilities": { schema_version: 1, confirmed_large_max_bytes: 1073741824 } }, inputSchema: { type: "object", properties: {} } }] }
            : rpc.method === "notifications/initialized"
              ? {}
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(callMcpTelegramTool(
        { name: "media_download_status", arguments: { job_id: "opaque-job-id" } },
        `http://127.0.0.1:${address.port}/mcp`,
      )).resolves.toMatchObject({ largeMediaSupported: true });
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("uses a real Streamable HTTP client to call the async status tool", async () => {
    const requests: unknown[] = [];
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const message: unknown = JSON.parse(body);
        requests.push(message);
        const rpc = message as { id?: number; method: string; params?: { name?: string; arguments?: { job_id: string } } };
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1.0.0" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", inputSchema: { type: "object", properties: {} } }] }
          : rpc.method === "tools/call"
            ? { content: [{ type: "text", text: JSON.stringify({ ...rpc.params?.arguments, state: "queued" }) }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(callMcpTelegramTool(
        { name: "media_download_status", arguments: { job_id: "opaque-job-id" } },
        `http://127.0.0.1:${address.port}/mcp`,
      )).resolves.toEqual({
        isError: false,
        content: [{ type: "text", text: JSON.stringify({ job_id: "opaque-job-id", state: "queued" }) }],
        largeMediaSupported: false,
      });
      expect(requests).toHaveLength(4);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("rejects a confirmed large-media request when the start tool does not advertise support", async () => {
    const methods: string[] = [];
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        methods.push(rpc.method);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", inputSchema: { type: "object", properties: {} } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(callMcpTelegramMediaTool(
        { name: "media_download_start", arguments: { entity: "-1", message_id: 1, confirmed_large_media: true } },
        `http://127.0.0.1:${address.port}/mcp`,
      )).rejects.toThrow("does not advertise large media confirmation support");
      expect(methods).not.toContain("tools/call");
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("passes a confirmed large-media request when the start tool advertises support", async () => {
    const methods: string[] = [];
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        methods.push(rpc.method);
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", _meta: { "mcp-telegram/media-download-capabilities": { schema_version: 1, confirmed_large_max_bytes: 1073741824 } }, inputSchema: { type: "object", properties: {} } }] }
            : rpc.method === "tools/call"
              ? { content: [{ type: "text", text: JSON.stringify({ job_id: "large-job", state: "queued" }) }] }
              : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    try {
      await expect(callMcpTelegramMediaTool(
        { name: "media_download_start", arguments: { entity: "-1", message_id: 1, confirmed_large_media: true } },
        `http://127.0.0.1:${address.port}/mcp`,
      )).resolves.toMatchObject({ isError: false, content: [{ type: "text", text: JSON.stringify({ job_id: "large-job", state: "queued" }) }] });
      expect(methods).toContain("tools/call");
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("reselects the adapter after a connection drops during a tool call", async () => {
    let listCount = 0;
    let dropCall = false;
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        if (rpc.method === "tools/call" && dropCall) {
          request.socket.destroy();
          return;
        }
        if (rpc.method === "tools/list") listCount += 1;
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    try {
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      dropCall = true;
      await expect(callMcpTelegramMediaTool({ name: "download_media", arguments: { entity: "-1", message_id: 1 } }, endpoint)).rejects.toThrow();
      dropCall = false;
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      expect(listCount).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("reuses the selected adapter per endpoint and reselects after a connection failure", async () => {
    let listCount = 0;
    let dropNextList = true;
    let dropInitialize = false;
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        if (rpc.method === "initialize" && dropInitialize) {
          request.socket.destroy();
          return;
        }
        if (rpc.method === "tools/list") {
          listCount += 1;
          if (dropNextList) {
            dropNextList = false;
            request.socket.destroy();
            return;
          }
        }
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    try {
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).rejects.toThrow();
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      expect(listCount).toBe(2);
      dropInitialize = true;
      await expect(callMcpTelegramMediaTool({ name: "download_media", arguments: { entity: "-1", message_id: 1 } }, endpoint)).rejects.toThrow();
      dropInitialize = false;
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      expect(listCount).toBe(3);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("rediscovers the adapter after an isError tool result", async () => {
    let listCount = 0;
    let callCount = 0;
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        if (rpc.method === "tools/list") listCount += 1;
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "media_download_start", inputSchema: { type: "object", properties: {} } }, { name: "media_download_status", inputSchema: { type: "object", properties: {} } }] }
            : rpc.method === "tools/call" ? { isError: ++callCount === 1 } : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    try {
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "legacy" });
      await expect(callMcpTelegramMediaTool({ name: "media_download_start", arguments: { entity: "-1", message_id: 1 } }, endpoint)).resolves.toMatchObject({ isError: true });
      expect(listCount).toBe(1);
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "legacy" });
      expect(listCount).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("keeps a newer discovery when an older failed discovery settles later", async () => {
    let listCount = 0;
    let holdFirstList = true;
    let heldSocket: { destroy(): void } | undefined;
    let resolveFirstListArrived: (() => void) | undefined;
    const firstListArrived = new Promise<void>((resolve) => { resolveFirstListArrived = resolve; });
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        if (rpc.method === "tools/call") {
          request.socket.destroy();
          return;
        }
        if (rpc.method === "tools/list") {
          listCount += 1;
          if (holdFirstList) {
            holdFirstList = false;
            heldSocket = request.socket;
            resolveFirstListArrived?.();
            return;
          }
        }
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    try {
      const older = discoverMediaDownloadAdapterFromEndpoint(endpoint);
      await firstListArrived;
      await expect(callMcpTelegramMediaTool({ name: "download_media", arguments: { entity: "-1", message_id: 1 } }, endpoint)).rejects.toThrow();
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      heldSocket?.destroy();
      await expect(older).rejects.toThrow();
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      expect(listCount).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("keeps a newer discovery when an older call fails after it was recorded", async () => {
    let listCount = 0;
    let heldCallSocket: { destroy(): void } | undefined;
    let resolveCallArrived: (() => void) | undefined;
    const callArrived = new Promise<void>((resolve) => { resolveCallArrived = resolve; });
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { readonly id?: number; readonly method: string } = JSON.parse(body);
        if (rpc.method === "tools/call") {
          heldCallSocket = request.socket;
          resolveCallArrived?.();
          return;
        }
        if (rpc.method === "tools/list") listCount += 1;
        const result = rpc.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1" } }
          : rpc.method === "tools/list"
            ? { tools: [{ name: "download_media", inputSchema: { type: "object", required: ["entity", "message_id"], properties: { entity: { type: "string" }, message_id: { type: "integer" } } }, outputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } }] }
            : {};
        response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
        response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    try {
      const olderCall = callMcpTelegramMediaTool({ name: "download_media", arguments: { entity: "-1", message_id: 1 } }, endpoint);
      await callArrived;
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      heldCallSocket?.destroy();
      await expect(olderCall).rejects.toThrow();
      await expect(discoverMediaDownloadAdapterFromEndpoint(endpoint)).resolves.toEqual({ kind: "sync" });
      expect(listCount).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("aborts the pending HTTP request when its signal is cancelled", async () => {
    let resolveToolRequest: (() => void) | undefined;
    let resolveRequestClosed: (() => void) | undefined;
    const toolRequest = new Promise<void>((resolve) => { resolveToolRequest = resolve; });
    const requestClosed = new Promise<void>((resolve) => { resolveRequestClosed = resolve; });
    const httpServer = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => {
        const rpc: { id?: number; method: string } = JSON.parse(body);
        if (rpc.method === "initialize") {
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
          response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-telegram", version: "1.0.0" } } }));
          return;
        }
        if (rpc.method === "notifications/initialized") {
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
          response.end();
          return;
        }
        if (rpc.method === "tools/list") {
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
          response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "media_download_start", inputSchema: { type: "object", properties: {} } }] } }));
          return;
        }
        if (rpc.method === "tools/call") {
          response.on("close", () => {
            if (!response.writableFinished) resolveRequestClosed?.();
          });
          response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "test-session", "mcp-protocol-version": "2025-03-26" });
          response.flushHeaders();
          resolveToolRequest?.();
          return;
        }
        response.end();
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not bind");
    const controller = new AbortController();
    try {
      const pending = callMcpTelegramTool(
        { name: "media_download_status", arguments: { job_id: "opaque-job-id" } },
        `http://127.0.0.1:${address.port}/mcp`,
        { signal: controller.signal },
      );
      await toolRequest;
      controller.abort(new Error("cancelled"));
      await expect(pending).rejects.toThrow("cancelled");
      await requestClosed;
    } finally {
      controller.abort();
      httpServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  });

});
