import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// vi.hoisted() ensures the variable is declared before vi.mock factories run.
const getSttSettingsMock = vi.hoisted(() => vi.fn());

const mockStt = vi.hoisted(() => ({
  apiUrl: "",
  apiKey: "",
  model: "whisper-large-v3-turbo",
  language: "",
}));

vi.mock("../../src/config.js", () => ({
  config: {
    stt: mockStt,
    // Provide minimal stubs for properties that other modules read at import time
    // (e.g., opencode/client.ts reads config.opencode during module initialization
    // and may get loaded via the test setup's resetSingletonState).
    telegram: { token: "test", allowedUserId: 0, proxyUrl: "" },
    opencode: {
      apiUrl: "http://localhost:4096",
      username: "opencode",
      password: "",
      model: { provider: "test", modelId: "test" },
    },
    server: { logLevel: "error" },
    bot: {
      sessionsListLimit: 10,
      projectsListLimit: 10,
      locale: "en",
      serviceMessagesIntervalSec: 5,
      hideThinkingMessages: false,
      hideToolCallMessages: false,
    },
    files: { maxFileSizeKb: 100 },
  },
}));

vi.mock("../../src/settings/manager.js", () => ({
  getSttSettings: getSttSettingsMock,
}));

const transcribeWithGoogleMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/stt/google-transcribe.js", () => ({
  transcribeWithGoogle: transcribeWithGoogleMock,
}));

import {
  SttModelNotInstalledError,
  computeSttTimeoutMs,
  QUEUE_POLL_INTERVAL_MS,
  isSttConfigured,
  transcribeAudio,
} from "../../src/stt/client.js";
import { SttServiceError } from "../../src/stt/service-error.js";
import { withSttQueueObserver } from "../../src/stt/queue-observer.js";
import { logger } from "../../src/utils/logger.js";

describe("computeSttTimeoutMs", () => {
  it("scales with measured duration: duration * 5 + 30 seconds", () => {
    expect(computeSttTimeoutMs(60)).toBe(330_000);
    expect(computeSttTimeoutMs(1)).toBe(35_000);
  });

  it.each([undefined, 0, -5, NaN, Infinity])("falls back to 120 s for %s", (duration) => {
    expect(computeSttTimeoutMs(duration)).toBe(120_000);
  });

  it.each([70.123, 0.0004, 3.3333, 98765.4321])(
    "returns a whole number of milliseconds for fractional duration %s",
    (duration) => {
      expect(Number.isInteger(computeSttTimeoutMs(duration))).toBe(true);
    },
  );
});

describe("isSttConfigured", () => {
  beforeEach(() => {
    mockStt.apiUrl = "";
    mockStt.apiKey = "";
    mockStt.model = "whisper-large-v3-turbo";
    mockStt.language = "";
    getSttSettingsMock.mockReturnValue({ provider: "local", model: "small" });
  });

  it("returns false when both apiUrl and apiKey are empty", () => {
    expect(isSttConfigured()).toBe(false);
  });

  it("returns false when only apiUrl is set", () => {
    mockStt.apiUrl = "https://api.groq.com/openai/v1";
    expect(isSttConfigured()).toBe(false);
  });

  it("returns false when only apiKey is set", () => {
    mockStt.apiKey = "sk-test-key";
    expect(isSttConfigured()).toBe(false);
  });

  it("returns true when both apiUrl and apiKey are set", () => {
    mockStt.apiUrl = "https://api.groq.com/openai/v1";
    mockStt.apiKey = "sk-test-key";
    expect(isSttConfigured()).toBe(true);
  });

  it("returns true for the Google provider without any local STT configuration", () => {
    getSttSettingsMock.mockReturnValue({ provider: "google", model: "small" });

    expect(isSttConfigured()).toBe(true);
  });
});

describe("transcribeAudio Google routing", () => {
  beforeEach(() => {
    mockStt.apiUrl = "";
    mockStt.apiKey = "";
    vi.clearAllMocks();
    getSttSettingsMock.mockReturnValue({
      provider: "google",
      model: "small",
      google: { model: "gemini-3.5-transcribe", mode: "smart" },
    });
    transcribeWithGoogleMock.mockResolvedValue({ text: "привет" });
  });

  it("routes to Google without local STT_API_URL/STT_API_KEY", async () => {
    const audio = Buffer.from("OggS");

    const result = await transcribeAudio(audio, "voice.ogg", { durationSeconds: 7 });

    expect(result).toEqual({ text: "привет" });
    expect(transcribeWithGoogleMock).toHaveBeenCalledWith(
      audio,
      "voice.ogg",
      expect.objectContaining({
        model: "gemini-3.5-transcribe",
        mode: "smart",
        durationSeconds: 7,
        timeoutMs: 65_000,
      }),
    );
  });
});

function transcribeError(): Promise<unknown> {
  return transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga").catch((err: unknown) => err);
}

describe("transcribeAudio", () => {
  beforeEach(() => {
    mockStt.apiUrl = "https://api.groq.com/openai/v1";
    mockStt.apiKey = "sk-test-key";
    mockStt.model = "whisper-large-v3-turbo";
    mockStt.language = "";
    vi.restoreAllMocks();
    getSttSettingsMock.mockReturnValue({ model: "small", prewarm: false, idleMinutes: 100 });
  });

  it("throws when STT is not configured", async () => {
    mockStt.apiUrl = "";
    mockStt.apiKey = "";

    const audioBuffer = Buffer.from("fake-audio-data");
    await expect(transcribeAudio(audioBuffer, "test.ogg")).rejects.toThrow("STT is not configured");
  });

  it("sends correct request and returns transcription text", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Hello world" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const audioBuffer = Buffer.from("fake-audio-data");
    const result = await transcribeAudio(audioBuffer, "voice.oga");

    expect(result).toEqual({ text: "Hello world" });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer sk-test-key",
    );
    expect(options?.body).toBeInstanceOf(FormData);
  });

  it("passes a dispatcher so undici's default 300s headers timeout does not cut long transcriptions", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Hello" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga", { timeoutMs: 900_000 });

    const init = fetchSpy.mock.calls[0][1] as RequestInit & { dispatcher?: unknown };
    expect(init.dispatcher).toBeDefined();
    const symbols = Object.getOwnPropertySymbols(init.dispatcher as object);
    const optionsSymbol = symbols.find((symbol) => symbol.description === "options");
    const agentOptions = optionsSymbol
      ? (init.dispatcher as Record<symbol, { headersTimeout?: number; bodyTimeout?: number }>)[
          optionsSymbol
        ]
      : undefined;
    expect(agentOptions?.headersTimeout).toBe(4_500_000);
    expect(agentOptions?.bodyTimeout).toBe(4_500_000);
  });

  it("hands undici a whole-number timeout even when the caller passes a fractional one", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Hello" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga", { timeoutMs: 170_246.5 });

    const init = fetchSpy.mock.calls[0][1] as RequestInit & { dispatcher?: unknown };
    const symbols = Object.getOwnPropertySymbols(init.dispatcher as object);
    const optionsSymbol = symbols.find((symbol) => symbol.description === "options");
    const agentOptions = optionsSymbol
      ? (init.dispatcher as Record<symbol, { headersTimeout?: number; bodyTimeout?: number }>)[
          optionsSymbol
        ]
      : undefined;
    expect(Number.isInteger(agentOptions?.headersTimeout)).toBe(true);
    expect(Number.isInteger(agentOptions?.bodyTimeout)).toBe(true);
  });

  it("sends X-Job-Id and reports the service queue position to the observer", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let finish: (response: Response) => void = () => {};
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        if (String(input).includes("/queue/")) {
          return new Response(JSON.stringify({ state: "queued", position: 2, total: 3 }), {
            status: 200,
          });
        }
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      });
      const seen: unknown[] = [];

      const pending = withSttQueueObserver(
        (status) => seen.push(status),
        () => transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga"),
      );
      await vi.advanceTimersByTimeAsync(QUEUE_POLL_INTERVAL_MS);
      finish(new Response(JSON.stringify({ text: "Hello" }), { status: 200 }));
      await expect(pending).resolves.toEqual({ text: "Hello" });

      const postInit = fetchSpy.mock.calls[0][1] as RequestInit;
      const jobId = (postInit.headers as Record<string, string>)["X-Job-Id"];
      expect(jobId).toMatch(/^bot-[0-9a-f]{12}$/);
      expect(String(fetchSpy.mock.calls[1][0])).toBe(
        `https://api.groq.com/openai/v1/queue/${jobId}`,
      );
      expect(seen).toEqual([{ state: "queued", position: 2, total: 3 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not send X-Job-Id or poll without an observer", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ text: "Hello" }), { status: 200 }));

    await transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga");

    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-Job-Id"]).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("includes language in form data when configured", async () => {
    mockStt.language = "en";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Hello" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const audioBuffer = Buffer.from("fake-audio-data");
    await transcribeAudio(audioBuffer, "voice.oga");

    const formData = fetchSpy.mock.calls[0][1]?.body as FormData;
    expect(formData.get("language")).toBe("en");
    expect(formData.get("response_format")).toBe("json");
  });

  it("sends the applied STT model in form data", async () => {
    getSttSettingsMock.mockReturnValue({ model: "medium", prewarm: false, idleMinutes: 100 });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Hi" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga");

    const formData = fetchSpy.mock.calls[0][1]?.body as FormData;
    expect(formData.get("model")).toBe("medium");
  });

  it("does not include language when not configured", async () => {
    mockStt.language = "";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ text: "Bonjour" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const audioBuffer = Buffer.from("fake-audio-data");
    await transcribeAudio(audioBuffer, "voice.oga");

    const formData = fetchSpy.mock.calls[0][1]?.body as FormData;
    expect(formData.get("language")).toBeNull();
  });

  it("throws on non-OK HTTP response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Rate limit exceeded", {
        status: 429,
        statusText: "Too Many Requests",
      }),
    );

    const audioBuffer = Buffer.from("fake-audio-data");
    await expect(transcribeAudio(audioBuffer, "voice.oga")).rejects.toThrow(
      "STT API returned HTTP 429: Rate limit exceeded",
    );
  });

  it("throws a typed service error carrying the HTTP status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 401 }));

    const error = await transcribeError();

    expect(error).toBeInstanceOf(SttServiceError);
    expect((error as SttServiceError).kind).toBe("unauthorized");
    expect((error as SttServiceError).status).toBe(401);
  });

  it("classifies the FastAPI body-parse 400 as bodyParse", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ detail: "There was an error parsing the body" }, { status: 400 }),
    );

    const error = await transcribeError();

    expect((error as SttServiceError).kind).toBe("bodyParse");
  });

  it("classifies a refused connection as unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
      }),
    );

    const error = await transcribeError();

    expect((error as SttServiceError).kind).toBe("unreachable");
  });

  it("classifies an undici headers timeout as timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("timeout"), { code: "UND_ERR_HEADERS_TIMEOUT" }),
      }),
    );

    const error = await transcribeError();

    expect((error as SttServiceError).kind).toBe("timeout");
  });

  it("throws a typed not-installed error on 409 model_not_installed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ detail: "model_not_installed: medium" }, { status: 409 }),
    );

    const error = await transcribeError();

    expect(error).toBeInstanceOf(SttModelNotInstalledError);
    expect((error as SttModelNotInstalledError).model).toBe("medium");
  });

  it("keeps a plain error for other 409 responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("conflict", { status: 409, statusText: "Conflict" }),
    );

    const error = await transcribeError();

    expect(error).not.toBeInstanceOf(SttModelNotInstalledError);
    expect((error as Error).message).toBe("STT API returned HTTP 409: conflict");
  });

  describe("model_not_installed fallback", () => {
    function mockSttService(options: {
      models: () => Response;
      transcription: (model: string) => Response;
    }): string[] {
      const requestedModels: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        if (String(input).endsWith("/models")) {
          return options.models();
        }
        const model = String((init?.body as FormData).get("model"));
        requestedModels.push(model);
        return options.transcription(model);
      });
      return requestedModels;
    }

    const modelList = (installed: Record<string, boolean>) => () =>
      Response.json({
        data: Object.entries(installed).map(([id, isInstalled]) => ({
          id,
          installed: isInstalled,
          downloading: false,
          download_error: null,
        })),
        capabilities: { download: true, prewarm: false },
      });

    const notInstalled = (model: string) =>
      Response.json({ detail: `model_not_installed: ${model}` }, { status: 409 });

    it("retries once with the first installed model in /v1/models order and warns", async () => {
      const requested = mockSttService({
        models: modelList({ small: false, medium: true, "large-v3-turbo": true }),
        transcription: (model) =>
          model === "small" ? notInstalled(model) : Response.json({ text: "Привет" }),
      });

      const result = await transcribeAudio(Buffer.from("fake-audio-data"), "voice.oga");

      expect(result).toEqual({ text: "Привет" });
      expect(requested).toEqual(["small", "medium"]);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("medium"));
    });

    it("throws the not-installed error with the requested model and no installed models", async () => {
      const requested = mockSttService({
        models: modelList({ small: false, medium: false }),
        transcription: notInstalled,
      });

      const error = await transcribeError();

      expect(error).toBeInstanceOf(SttModelNotInstalledError);
      expect((error as SttModelNotInstalledError).model).toBe("small");
      expect((error as SttModelNotInstalledError).installed).toEqual([]);
      expect(requested).toEqual(["small"]);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("requested=small"));
    });

    it("throws the not-installed error with unknown installed models when /v1/models fails", async () => {
      const requested = mockSttService({
        models: () => new Response("down", { status: 500 }),
        transcription: notInstalled,
      });

      const error = await transcribeError();

      expect(error).toBeInstanceOf(SttModelNotInstalledError);
      expect((error as SttModelNotInstalledError).installed).toBeNull();
      expect(requested).toEqual(["small"]);
    });

    it("retries at most once even when the fallback model is also not installed", async () => {
      const requested = mockSttService({
        models: modelList({ small: false, medium: true }),
        transcription: notInstalled,
      });

      const error = await transcribeError();

      expect(error).toBeInstanceOf(SttModelNotInstalledError);
      expect((error as SttModelNotInstalledError).model).toBe("small");
      expect((error as SttModelNotInstalledError).installed).toEqual(["medium"]);
      expect(requested).toEqual(["small", "medium"]);
    });
  });

  it("throws when response has no text field", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ duration: 3.5 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const audioBuffer = Buffer.from("fake-audio-data");
    await expect(transcribeAudio(audioBuffer, "voice.oga")).rejects.toThrow(
      "STT API response does not contain a text field",
    );
  });

  it("aborts after the duration-based timeout and reports it", async () => {
    vi.useFakeTimers();
    try {
      let receivedSignal: AbortSignal | undefined;
      vi.spyOn(globalThis, "fetch").mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            receivedSignal = init?.signal ?? undefined;
            receivedSignal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );

      const audioBuffer = Buffer.from("fake-audio-data");
      const result = transcribeAudio(audioBuffer, "voice.oga", { durationSeconds: 60 });
      const assertion = expect(result).rejects.toThrow("STT request timed out after 330000ms");

      await vi.advanceTimersByTimeAsync(329_999);
      expect(receivedSignal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(receivedSignal?.aborted).toBe(true);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("explicit timeoutMs overrides the duration-based timeout", async () => {
    vi.useFakeTimers();
    try {
      let receivedSignal: AbortSignal | undefined;
      vi.spyOn(globalThis, "fetch").mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            receivedSignal = init?.signal ?? undefined;
            receivedSignal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      );

      const audioBuffer = Buffer.from("fake-audio-data");
      const result = transcribeAudio(audioBuffer, "voice.oga", {
        durationSeconds: 60,
        timeoutMs: 5_000,
      });
      const assertion = expect(result).rejects.toThrow("STT request timed out after 5000ms");

      await vi.advanceTimersByTimeAsync(5_000);
      expect(receivedSignal?.aborted).toBe(true);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
