import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../../src/tts/client.js", () => ({
  TtsProviderError: class TtsProviderError extends Error {
    constructor(
      message: string,
      readonly status?: number,
      readonly providerMessage?: string,
      readonly retryAfterSec?: number,
    ) {
      super(message);
    }
  },
}));

const mocks = vi.hoisted(() => ({
  transcribeWithGoogleClient: vi.fn(),
  loadCatalogForConfig: vi.fn(),
  getAvailability: vi.fn(),
  recordKeyRateLimit: vi.fn(),
  store: { getAvailability: vi.fn(), recordCooldown: vi.fn() },
  stt: {
    googleApiKey: "",
    googleApiUrl: "",
    language: "ru",
  },
}));

vi.mock("../../src/config.js", () => ({
  config: {
    stt: mocks.stt,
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
    tts: { geminiKeysDir: "", geminiApiKey: "" },
  },
}));

vi.mock("../../src/book/key-gate.js", () => ({
  keyStore: () => mocks.store,
  loadCatalogForConfig: mocks.loadCatalogForConfig,
  recordKeyRateLimit: mocks.recordKeyRateLimit,
}));

vi.mock("../../src/stt/google-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/stt/google-client.js")>();
  return { ...actual, transcribeWithGoogleClient: mocks.transcribeWithGoogleClient };
});

import { SttGoogleError } from "../../src/stt/google-client.js";
import { transcribeWithGoogle } from "../../src/stt/google-transcribe.js";

const AUDIO = Buffer.from("OggS");
const REQUEST = {
  model: "gemini-3.5-transcribe",
  mode: "verbatim",
  durationSeconds: 5,
  timeoutMs: 40_000,
} as const;

function entry(id: string, sttModels: string[]) {
  return { id, apiKey: `key-${id}`, label: id, isPrimary: false, sttModels };
}

function rateLimited(retryAfterSec?: number): SttGoogleError {
  return new SttGoogleError("rateLimited", "limited", { status: 429, retryAfterSec });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stt.googleApiKey = "";
  mocks.stt.googleApiUrl = "";
  mocks.loadCatalogForConfig.mockResolvedValue({
    entries: [entry("a", ["gemini-3.5-transcribe"]), entry("b", ["gemini-3.5-transcribe"])],
    skipped: [],
  });
  mocks.store.getAvailability.mockResolvedValue({ available: true });
  mocks.recordKeyRateLimit.mockResolvedValue(undefined);
  mocks.transcribeWithGoogleClient.mockResolvedValue({ text: "привет" });
});

describe("transcribeWithGoogle", () => {
  it("transcribes with the first opted-in key and uses the default base URL", async () => {
    const result = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST);

    expect(result).toEqual({ text: "привет" });
    expect(mocks.transcribeWithGoogleClient).toHaveBeenCalledWith(
      AUDIO,
      "voice.oga",
      expect.objectContaining({
        apiKey: "key-a",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.5-transcribe",
        mode: "verbatim",
        languageCodes: ["ru-RU"],
        durationSeconds: 5,
        timeoutMs: 40_000,
      }),
    );
    expect(mocks.recordKeyRateLimit).not.toHaveBeenCalled();
  });

  it("uses the configured base URL override", async () => {
    mocks.stt.googleApiUrl = "http://127.0.0.1:9/v1beta";

    await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST);

    expect(mocks.transcribeWithGoogleClient.mock.calls[0][2].baseUrl).toBe(
      "http://127.0.0.1:9/v1beta",
    );
  });

  it("prefers the single STT_GOOGLE_API_KEY over the key catalog", async () => {
    mocks.stt.googleApiKey = "env-key";

    await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST);

    expect(mocks.transcribeWithGoogleClient.mock.calls[0][2].apiKey).toBe("env-key");
    expect(mocks.loadCatalogForConfig).not.toHaveBeenCalled();
  });

  it("skips catalog keys that did not opt into the model or are cooling down", async () => {
    mocks.loadCatalogForConfig.mockResolvedValue({
      entries: [entry("a", []), entry("b", ["gemini-3.5-transcribe"])],
      skipped: [],
    });

    await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST);

    expect(mocks.transcribeWithGoogleClient.mock.calls[0][2].apiKey).toBe("key-b");
  });

  it("throws noKey without any request when every opted-in key is cooling down", async () => {
    mocks.store.getAvailability.mockResolvedValue({
      available: false,
      record: { cooldownUntil: "2026-11-08T12:00:00.000Z", source: "retry-after" },
    });

    const error = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SttGoogleError);
    expect((error as SttGoogleError).kind).toBe("noKey");
    expect(mocks.transcribeWithGoogleClient).not.toHaveBeenCalled();
  });

  it("rejects audio over 600 seconds as tooLong before leasing a key or sending a request", async () => {
    const error = await transcribeWithGoogle(AUDIO, "voice.oga", {
      ...REQUEST,
      durationSeconds: 601,
    }).catch((e: unknown) => e);

    expect((error as SttGoogleError).kind).toBe("tooLong");
    expect(mocks.loadCatalogForConfig).not.toHaveBeenCalled();
    expect(mocks.transcribeWithGoogleClient).not.toHaveBeenCalled();
  });

  it("reports tooLong, not noKey, for oversized audio when no key is available", async () => {
    mocks.loadCatalogForConfig.mockResolvedValue({ entries: [], skipped: [] });
    const oversized = Buffer.alloc(14 * 1024 * 1024 + 1);

    const error = await transcribeWithGoogle(oversized, "voice.oga", REQUEST).catch(
      (e: unknown) => e,
    );

    expect((error as SttGoogleError).kind).toBe("tooLong");
    expect(mocks.loadCatalogForConfig).not.toHaveBeenCalled();
  });

  it("throws noKey when no catalog key opted into STT", async () => {
    mocks.loadCatalogForConfig.mockResolvedValue({ entries: [entry("a", [])], skipped: [] });

    const error = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST).catch((e: unknown) => e);

    expect((error as SttGoogleError).kind).toBe("noKey");
    expect(mocks.transcribeWithGoogleClient).not.toHaveBeenCalled();
  });

  it("cools the key on 429 and retries exactly once on another key", async () => {
    mocks.transcribeWithGoogleClient
      .mockRejectedValueOnce(rateLimited(120))
      .mockResolvedValueOnce({ text: "second" });

    const result = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST);

    expect(result.text).toBe("second");
    expect(mocks.recordKeyRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.recordKeyRateLimit).toHaveBeenCalledWith(
      "a",
      expect.objectContaining({ status: 429, retryAfterSec: 120 }),
      expect.any(Date),
      mocks.store,
    );
    expect(mocks.transcribeWithGoogleClient.mock.calls[1][2].apiKey).toBe("key-b");
  });

  it("does not retry a second time after a second 429", async () => {
    mocks.transcribeWithGoogleClient.mockRejectedValue(rateLimited());

    const error = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST).catch((e: unknown) => e);

    expect((error as SttGoogleError).kind).toBe("rateLimited");
    expect(mocks.transcribeWithGoogleClient).toHaveBeenCalledTimes(2);
    expect(mocks.recordKeyRateLimit).toHaveBeenCalledTimes(2);
  });

  it("does not cool the key on non-429 errors", async () => {
    mocks.transcribeWithGoogleClient.mockRejectedValue(
      new SttGoogleError("badInput", "bad", { status: 400 }),
    );

    const error = await transcribeWithGoogle(AUDIO, "voice.oga", REQUEST).catch((e: unknown) => e);

    expect((error as SttGoogleError).kind).toBe("badInput");
    expect(mocks.recordKeyRateLimit).not.toHaveBeenCalled();
    expect(mocks.transcribeWithGoogleClient).toHaveBeenCalledTimes(1);
  });
});
