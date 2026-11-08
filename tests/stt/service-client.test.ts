import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSttServiceClient } from "../../src/stt/service-client.js";

interface FakeBackend {
  baseUrl: string;
  requests: Array<{ method: string; path: string; authorization: string | undefined }>;
}

const servers: Server[] = [];

async function startBackend(
  respond: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<FakeBackend> {
  const requests: FakeBackend["requests"] = [];
  const server = createServer((request, response) => {
    requests.push({
      method: request.method ?? "",
      path: request.url ?? "",
      authorization: request.headers.authorization,
    });
    respond(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}/v1`, requests };
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

describe("createSttServiceClient status", () => {
  it("reads install state and download capability from GET /models with bearer auth", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 200, {
        data: [
          { id: "small", installed: false },
          { id: "medium", installed: true },
        ],
        capabilities: { download: true },
      }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.status();

    expect(backend.requests).toEqual([
      { method: "GET", path: "/v1/models", authorization: "Bearer key-1" },
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        models: [
          { id: "small", installed: false, downloading: false, downloadError: null },
          { id: "medium", installed: true, downloading: false, downloadError: null },
        ],
        downloadSupported: true,
        prewarmSupported: null,
      },
    });
  });

  it("reports install state as null and no download capability when the backend omits them", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 200, {
        object: "list",
        data: [{ id: "small", object: "model", owned_by: "local" }, { id: "unknown-model" }],
      }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.status();

    expect(result).toEqual({
      ok: true,
      value: {
        models: [{ id: "small", installed: null, downloading: false, downloadError: null }],
        downloadSupported: false,
        prewarmSupported: null,
      },
    });
  });

  it("reads downloading, download_error and the prewarm capability and ignores unknown fields", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 200, {
        data: [
          {
            id: "medium",
            installed: false,
            downloading: true,
            download_error: null,
            future_field: { anything: true },
          },
          { id: "small", installed: false, download_error: "disk full" },
        ],
        capabilities: { download: true, prewarm: true, future: 1 },
      }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.status();

    expect(result).toEqual({
      ok: true,
      value: {
        models: [
          { id: "medium", installed: false, downloading: true, downloadError: null },
          { id: "small", installed: false, downloading: false, downloadError: "disk full" },
        ],
        downloadSupported: true,
        prewarmSupported: true,
      },
    });
  });

  it("reports prewarm capability as null when the backend omits it", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 200, { data: [{ id: "small", installed: true }] }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.status();

    expect(result).toMatchObject({ ok: true, value: { prewarmSupported: null } });
  });

  it("reports unauthorized when the backend rejects the API key", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 401, { detail: "invalid or missing API key" }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "wrong" });

    expect(await client.status()).toEqual({ ok: false, reason: "unauthorized" });
  });

  it("reports not configured without calling the backend when no base URL is set", async () => {
    const client = createSttServiceClient({ baseUrl: "", apiKey: "key-1" });

    expect(await client.status()).toEqual({ ok: false, reason: "not_configured" });
  });

  it("reports a network failure instead of throwing when the backend is unreachable", async () => {
    const backend = await startBackend((_request, response) => sendJson(response, 200, {}));
    await new Promise<void>((resolve) => servers[0].close(() => resolve()));
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    expect(await client.status()).toEqual({ ok: false, reason: "network" });
  });
});

describe("createSttServiceClient download", () => {
  it("does not send a download request when the backend has no download capability", async () => {
    const backend = await startBackend((_request, response) =>
      sendJson(response, 200, { data: [{ id: "medium", installed: false }] }),
    );
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.download("medium");

    expect(result).toEqual({ ok: false, reason: "download_unavailable" });
    expect(backend.requests.filter((request) => request.method === "POST")).toEqual([]);
  });

  it("posts the download with bearer auth and accepts 202 when the capability is present", async () => {
    const backend = await startBackend((request, response) => {
      if (request.method === "POST") {
        response.writeHead(202);
        response.end();
        return;
      }
      sendJson(response, 200, {
        data: [{ id: "medium", installed: false }],
        capabilities: { download: true },
      });
    });
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.download("medium");

    expect(result).toEqual({ ok: true, value: undefined });
    expect(backend.requests).toContainEqual({
      method: "POST",
      path: "/v1/models/medium/download",
      authorization: "Bearer key-1",
    });
  });
});

describe("createSttServiceClient response bodies", () => {
  it("cancels the body of a non-OK status response", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const body = new ReadableStream({ cancel });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body, { status: 500 }));
    const client = createSttServiceClient({ baseUrl: "http://stt.test/v1", apiKey: "key-1" });

    expect(await client.status()).toEqual({ ok: false, reason: "http", status: 500 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels the body of a rejected download POST", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const body = new ReadableStream({ cancel });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? new Response(body, { status: 409 })
        : new Response(JSON.stringify({ data: [], capabilities: { download: true } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
    );
    const client = createSttServiceClient({ baseUrl: "http://stt.test/v1", apiKey: "key-1" });

    expect(await client.download("medium")).toEqual({ ok: false, reason: "http", status: 409 });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("createSttServiceClient apply", () => {
  it("is unavailable and never calls the backend because no apply endpoint exists", async () => {
    const backend = await startBackend((_request, response) => sendJson(response, 200, {}));
    const client = createSttServiceClient({ baseUrl: backend.baseUrl, apiKey: "key-1" });

    const result = await client.apply({
      provider: "local",
      model: "medium",
      prewarm: false,
      idleMinutes: 100,
      google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
    });

    expect(result).toEqual({ ok: false, reason: "apply_unavailable" });
    expect(backend.requests).toEqual([]);
  });
});
