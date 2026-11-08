import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  GOOGLE_STT_MAX_BYTES,
  SttGoogleError,
  transcribeWithGoogleClient,
  type GoogleTranscribeOptions,
} from "../../src/stt/google-client.js";

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

type Reply = (request: RecordedRequest, response: ServerResponse) => void;

const AUDIO = Buffer.from("OggS-fake-opus-payload");

let server: Server;
let baseUrl: string;
let requests: RecordedRequest[];
let routes: Record<string, Reply>;

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function completedResponse(text: string): unknown {
  return {
    id: "v1_test",
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text }] }],
  };
}

function happyRoutes(): Record<string, Reply> {
  return {
    "POST /v1beta/interactions": (_request, response) => {
      sendJson(response, 200, completedResponse("Привет, мир"));
    },
  };
}

function options(overrides: Partial<GoogleTranscribeOptions> = {}): GoogleTranscribeOptions {
  return {
    apiKey: "AIza-fake-test-key",
    baseUrl: `${baseUrl}/v1beta`,
    model: "gemini-3.5-transcribe",
    mode: "verbatim",
    languageCodes: [],
    durationSeconds: 5,
    timeoutMs: 5_000,
    ...overrides,
  };
}

async function transcribeError(
  audio: Buffer = AUDIO,
  overrides: Partial<GoogleTranscribeOptions> = {},
): Promise<SttGoogleError> {
  const error = await transcribeWithGoogleClient(audio, "voice.oga", options(overrides)).catch(
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(SttGoogleError);
  return error as SttGoogleError;
}

function interactionBody(): Record<string, unknown> {
  const interaction = requests.find((request) => request.url === "/v1beta/interactions");
  return JSON.parse(interaction?.body ?? "null") as Record<string, unknown>;
}

beforeEach(async () => {
  requests = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const recorded: RecordedRequest = {
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(recorded);
      const reply = routes[`${recorded.method} ${recorded.url}`];
      if (!reply) {
        sendJson(response, 404, { error: { message: "no route" } });
        return;
      }
      reply(recorded, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  routes = happyRoutes();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("transcribeWithGoogleClient", () => {
  it("sends the audio inline as base64 to the Interactions API and returns the transcript", async () => {
    const result = await transcribeWithGoogleClient(AUDIO, "voice.oga", options());

    expect(result).toEqual({ text: "Привет, мир" });
    expect(requests).toHaveLength(1);
    const interaction = requests[0];
    expect(interaction.method).toBe("POST");
    expect(interaction.headers["x-goog-api-key"]).toBe("AIza-fake-test-key");
    expect(interactionBody()).toEqual({
      model: "gemini-3.5-transcribe",
      input: [{ type: "audio", data: AUDIO.toString("base64"), mime_type: "audio/ogg" }],
      generation_config: { transcription_config: {} },
    });
  });

  it("maps .opus files to audio/opus", async () => {
    await transcribeWithGoogleClient(AUDIO, "voice.opus", options());

    const input = (interactionBody().input as Array<{ mime_type: string }>)[0];
    expect(input.mime_type).toBe("audio/opus");
  });

  it("sends language codes only when they are configured", async () => {
    await transcribeWithGoogleClient(AUDIO, "voice.oga", options({ languageCodes: ["ru-RU"] }));

    const config = interactionBody().generation_config as {
      transcription_config: { language_codes?: string[] };
    };
    expect(config.transcription_config.language_codes).toEqual(["ru-RU"]);
  });

  it("sends smart mode as a string and omits mode for the verbatim default", async () => {
    await transcribeWithGoogleClient(AUDIO, "voice.oga", options({ mode: "smart" }));
    const smart = interactionBody().generation_config as {
      transcription_config: { mode?: unknown };
    };
    expect(smart.transcription_config.mode).toBe("smart");

    requests = [];
    await transcribeWithGoogleClient(AUDIO, "voice.oga", options({ mode: "verbatim" }));
    const verbatim = interactionBody().generation_config as {
      transcription_config: { mode?: unknown };
    };
    expect(verbatim.transcription_config.mode).toBeUndefined();
  });

  it("reads text only from model_output steps and ignores output_text", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      sendJson(response, 200, {
        status: "completed",
        output_text: "not used",
        steps: [
          { type: "thought", content: [{ type: "text", text: "ignored" }] },
          {
            type: "model_output",
            content: [
              { type: "text", text: "А" },
              { type: "annotation", text: "ignored" },
              { type: "text", text: "Б" },
            ],
          },
        ],
      });
    };

    const result = await transcribeWithGoogleClient(AUDIO, "voice.oga", options());

    expect(result.text).toBe("АБ");
  });

  it("returns empty text when the completed response has no steps (no speech)", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      sendJson(response, 200, { status: "completed", id: "v1_tone" });
    };

    const result = await transcribeWithGoogleClient(AUDIO, "voice.oga", options());

    expect(result.text).toBe("");
  });

  it("maps a non-completed status to failed", async () => {
    for (const status of ["failed", "incomplete", "cancelled"]) {
      routes["POST /v1beta/interactions"] = (_request, response) => {
        sendJson(response, 200, { status, errors: [{ code: "x", message: "raw detail" }] });
      };

      const error = await transcribeError();

      expect(error.kind, status).toBe("failed");
      expect(error.message).not.toContain("raw detail");
    }
  });

  it("maps HTTP 429 to rateLimited, keeps the provider error and Retry-After", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      response.writeHead(429, { "Retry-After": "120", "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }));
    };

    const error = await transcribeError();

    expect(error.kind).toBe("rateLimited");
    expect(error.providerError?.status).toBe(429);
    expect(error.providerError?.retryAfterSec).toBe(120);
  });

  it("maps HTTP 400 to badInput", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      sendJson(response, 400, { error: { message: "unsupported audio" } });
    };

    expect((await transcribeError()).kind).toBe("badInput");
  });

  it("maps HTTP 5xx to failed", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      sendJson(response, 503, { error: { message: "unavailable" } });
    };

    expect((await transcribeError()).kind).toBe("failed");
  });

  it("maps a response slower than the timeout to timeout", async () => {
    routes["POST /v1beta/interactions"] = (_request, response) => {
      setTimeout(() => sendJson(response, 200, completedResponse("late")), 300);
    };

    const error = await transcribeError(AUDIO, { timeoutMs: 50 });

    expect(error.kind).toBe("timeout");
  });

  it("rejects audio longer than 600 seconds before any request", async () => {
    const error = await transcribeError(AUDIO, { durationSeconds: 601 });

    expect(error.kind).toBe("tooLong");
    expect(requests).toHaveLength(0);
  });

  it("accepts audio at the 14 MiB raw limit and sends it inline", async () => {
    const atLimit = Buffer.alloc(GOOGLE_STT_MAX_BYTES);

    const result = await transcribeWithGoogleClient(atLimit, "voice.oga", options());

    expect(result.text).toBe("Привет, мир");
    expect(requests).toHaveLength(1);
  });

  it("rejects audio one byte over the raw limit before any request", async () => {
    const oversized = Buffer.alloc(GOOGLE_STT_MAX_BYTES + 1);

    const error = await transcribeError(oversized);

    expect(error.kind).toBe("tooLong");
    expect(requests).toHaveLength(0);
  });

  it("keeps the base64 request body under 20 MB at the raw limit", () => {
    const base64Bytes = Math.ceil(GOOGLE_STT_MAX_BYTES / 3) * 4;

    expect(base64Bytes).toBeLessThan(20 * 1000 * 1000);
  });

  it("rejects an unsupported file extension before any request", async () => {
    const badFormat = await transcribeWithGoogleClient(AUDIO, "voice.xyz", options()).catch(
      (err: unknown) => err,
    );
    expect((badFormat as SttGoogleError).kind).toBe("badInput");
    expect(requests).toHaveLength(0);
  });
});
