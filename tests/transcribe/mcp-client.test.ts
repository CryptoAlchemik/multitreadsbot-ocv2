import { createServer } from "node:http";
import { afterEach, vi } from "vitest";
import { describe, expect, it } from "vitest";
import { callMcpTelegramTool } from "../../src/transcribe/mcp-client.js";

afterEach(() => vi.useRealTimers());

describe("callMcpTelegramTool HTTP integration", () => {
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
      });
      expect(requests).toHaveLength(3);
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
