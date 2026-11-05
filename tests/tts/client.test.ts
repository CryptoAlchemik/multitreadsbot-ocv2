import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const mockTts = vi.hoisted(() => ({
  provider: "openai" as "openai" | "gemini" | "gcloud" | "piper",
  apiUrl: "",
  apiKey: "",
  model: "gpt-4o-mini-tts",
  voice: "alloy",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash-preview-tts",
  geminiVoice: "Kore",
  geminiApiUrl: "",
  gcloudApiKey: "",
  gcloudApiUrl: "",
  gcloudVoice: "ru-RU-Wavenet-A",
  gcloudLanguageCode: "ru-RU",
  piperApiUrl: "http://127.0.0.1:5005",
  piperVoice: "ru_RU-irina-medium",
}));

const mockSelection = vi.hoisted(() => ({
  value: {} as {
    provider?: "openai" | "gemini" | "gcloud" | "piper";
    geminiModel?: string;
    geminiVoice?: string;
    piperVoice?: string;
  },
}));

vi.mock("../../src/settings/manager.js", () => ({
  getTtsSelection: () => ({ ...mockSelection.value }),
}));

vi.mock("../../src/config.js", () => ({
  config: {
    tts: mockTts,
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
      commandsListLimit: 10,
      scheduledTasksPollIntervalSec: 30,
      locale: "en",
      serviceMessagesIntervalSec: 5,
      hideThinkingMessages: false,
      hideToolCallMessages: false,
      messageFormatMode: "markdown",
    },
    files: { maxFileSizeKb: 100 },
    stt: {
      apiUrl: "",
      apiKey: "",
      model: "whisper-large-v3-turbo",
      language: "",
    },
  },
}));

import { isTtsConfigured, pcmToWav, synthesizeGeminiSpeech, synthesizeSpeech } from "../../src/tts/client.js";
import { TtsTruncatedError } from "../../src/tts/gemini-audio.js";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function geminiAudioResponse(mimeType: string, bytes: number[]): Response {
  return jsonResponse({
    candidates: [
      {
        content: {
          parts: [{ inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } }],
        },
      },
    ],
  });
}

describe("isTtsConfigured", () => {
  beforeEach(() => {
    mockSelection.value = {};
    mockTts.provider = "openai";
    mockTts.apiUrl = "";
    mockTts.apiKey = "";
    mockTts.model = "gpt-4o-mini-tts";
    mockTts.voice = "alloy";
    mockTts.geminiApiKey = "";
    mockTts.gcloudApiKey = "";
  });

  it("returns false when openai credentials are missing", () => {
    mockTts.apiUrl = "https://api.openai.com/v1";
    expect(isTtsConfigured()).toBe(false);
  });

  it("returns true when openai credentials are set", () => {
    mockTts.apiUrl = "https://api.openai.com/v1";
    mockTts.apiKey = "sk-test-key";
    expect(isTtsConfigured()).toBe(true);
  });

  it("returns false when gemini key is missing", () => {
    mockTts.provider = "gemini";
    expect(isTtsConfigured()).toBe(false);
  });

  it("returns true when gemini key is set", () => {
    mockTts.provider = "gemini";
    mockTts.geminiApiKey = "gemini-test-key";
    expect(isTtsConfigured()).toBe(true);
  });

  it("returns false when gcloud key is missing", () => {
    mockTts.provider = "gcloud";
    expect(isTtsConfigured()).toBe(false);
  });

  it("returns true when gcloud key is set", () => {
    mockTts.provider = "gcloud";
    mockTts.gcloudApiKey = "gcloud-test-key";
    expect(isTtsConfigured()).toBe(true);
  });
});

describe("synthesizeSpeech - gemini", () => {
  beforeEach(() => {
    mockTts.provider = "gemini";
    mockTts.geminiApiKey = "gemini-test-key";
    mockTts.geminiModel = "gemini-2.5-flash-preview-tts";
    mockTts.geminiVoice = "Kore";
    vi.restoreAllMocks();
  });

  it("sends :generateContent request with Read out loud prompt prefix and decodes audio", async () => {
    const audioBytes = [1, 2, 3, 4];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: "audio/mpeg",
                      data: Buffer.from(audioBytes).toString("base64"),
                    },
                  },
                ],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const result = await synthesizeSpeech("Привет мир");

    expect(result.filename).toBe("assistant-reply.mp3");
    expect(result.mimeType).toBe("audio/mpeg");
    expect(result.buffer).toEqual(Buffer.from(audioBytes));

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
    );
    const body = JSON.parse(String(options?.body)) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(body.contents[0].parts[0].text).toBe("Read out loud: Привет мир");
  });

  it.each([
    ["Read the following aloud", "Read the following aloud"],
    ["read this", "read this"],
    ["Ready for launch", "Read out loud: Ready for launch"],
    ["Reading is fun", "Read out loud: Reading is fun"],
  ])("prompt prefix for %j is %j", async (input, expectedPrompt) => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(geminiAudioResponse("audio/mpeg", [1]));

    await synthesizeSpeech(input);

    const [, options] = fetchSpy.mock.calls[0];
    const body = JSON.parse(String(options?.body)) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(body.contents[0].parts[0].text).toBe(expectedPrompt);
  });

  it("wraps raw PCM in a WAV container with the rate from the mime type", async () => {
    const pcm = [0, 0, 1, 0, 2, 0, 3, 0];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      geminiAudioResponse("audio/L16;codec=pcm;rate=16000", pcm),
    );

    const result = await synthesizeSpeech("Hello");

    expect(result.filename).toBe("assistant-reply.wav");
    expect(result.mimeType).toBe("audio/wav");
    expect(result.buffer.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(result.buffer.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(result.buffer.readUInt32LE(24)).toBe(16000);
    expect(result.buffer.subarray(44)).toEqual(Buffer.from(pcm));
  });

  it("falls back to 24000 Hz when the PCM mime type has no rate", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(geminiAudioResponse("audio/L16", [0, 0]));

    const result = await synthesizeSpeech("Hello");

    expect(result.buffer.readUInt32LE(24)).toBe(24000);
  });

  it("concatenates audio spread over several inline parts", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { inlineData: { mimeType: "audio/mpeg", data: Buffer.from([1, 2]).toString("base64") } },
                { inlineData: { mimeType: "audio/mpeg", data: Buffer.from([3, 4]).toString("base64") } },
              ],
            },
          },
        ],
      }),
    );

    const result = await synthesizeSpeech("Hello");

    expect(result.buffer).toEqual(Buffer.from([1, 2, 3, 4]));
  });

  it("throws TtsTruncatedError when the model stops at MAX_TOKENS", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        candidates: [
          {
            finishReason: "MAX_TOKENS",
            content: {
              parts: [{ inlineData: { mimeType: "audio/mpeg", data: Buffer.from([1]).toString("base64") } }],
            },
          },
        ],
      }),
    );

    await expect(synthesizeSpeech("Hello")).rejects.toBeInstanceOf(TtsTruncatedError);
  });
});

describe("pcmToWav", () => {
  it("writes a 44-byte header describing 16-bit mono PCM", () => {
    // Arrange
    const pcm = Buffer.from([1, 2, 3, 4]);

    // Act
    const wav = pcmToWav(pcm, 24000);

    // Assert
    expect(wav.length).toBe(44 + pcm.length);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.toString("ascii", 12, 16)).toBe("fmt ");
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(28)).toBe(48000);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString("ascii", 36, 40)).toBe("data");
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44)).toEqual(pcm);
  });
});

describe("synthesizeSpeech - gcloud", () => {
  beforeEach(() => {
    mockTts.provider = "gcloud";
    mockTts.gcloudApiKey = "gcloud-test-key";
    mockTts.gcloudApiUrl = "";
    vi.restoreAllMocks();
  });

  it("uses the texttospeech.googleapis.com endpoint by default", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ audioContent: Buffer.from([9, 9]).toString("base64") }));

    const result = await synthesizeSpeech("Привет");

    expect(fetchSpy.mock.calls[0][0]).toBe(
      "https://texttospeech.googleapis.com/v1/text:synthesize",
    );
    expect(result.filename).toBe("assistant-reply.mp3");
    expect(result.buffer).toEqual(Buffer.from([9, 9]));
  });
});

describe("synthesizeSpeech - request timeout", () => {
  beforeEach(() => {
    mockTts.provider = "openai";
    mockTts.apiUrl = "https://api.example.com/v1";
    mockTts.apiKey = "sk-test-key";
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("aborts a slow response body read once the timeout elapses", async () => {
    // Arrange: headers arrive immediately, body never completes until aborted
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const signal = init?.signal as AbortSignal;
      return {
        ok: true,
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((_resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new DOMException("The operation was aborted.", "AbortError")),
            );
          }),
      } as unknown as Response;
    });

    // Act
    const pending = synthesizeSpeech("Hello");
    const assertion = expect(pending).rejects.toThrow("TTS request timed out after 120000ms");
    await vi.advanceTimersByTimeAsync(120_000);

    // Assert
    await assertion;
  });
});

describe("synthesizeSpeech - piper", () => {
  beforeEach(() => {
    mockTts.provider = "piper";
    mockTts.piperApiUrl = "http://127.0.0.1:5005/";
    mockTts.piperVoice = "ru_RU-denis-medium";
    vi.restoreAllMocks();
  });

  it("is configured when the service URL is set", () => {
    expect(isTtsConfigured()).toBe(true);
    mockTts.piperApiUrl = "";
    expect(isTtsConfigured()).toBe(false);
  });

  it("posts text and voice to /synthesize and returns the WAV body", async () => {
    const wav = Buffer.from("RIFFdata");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(wav, { status: 200, headers: { "Content-Type": "audio/wav" } }),
      );

    const result = await synthesizeSpeech("  Привет  ");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:5005/synthesize");
    expect(JSON.parse(String(init.body))).toEqual({
      text: "Привет",
      voice: "ru_RU-denis-medium",
    });
    expect(result.mimeType).toBe("audio/wav");
    expect(result.filename).toBe("assistant-reply.wav");
    expect(result.buffer.equals(wav)).toBe(true);
  });

  it("throws TtsProviderError with the service message on HTTP errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "voice not found: x" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(synthesizeSpeech("hello")).rejects.toMatchObject({
      name: "TtsProviderError",
      status: 404,
    });
  });
});

describe("wizard selection overrides", () => {
  beforeEach(() => {
    mockSelection.value = {};
    mockTts.provider = "openai";
    mockTts.apiUrl = "";
    mockTts.apiKey = "";
    mockTts.geminiApiKey = "gemini-test-key";
    mockTts.geminiModel = "gemini-2.5-flash-preview-tts";
    mockTts.geminiVoice = "Kore";
    mockTts.piperApiUrl = "http://127.0.0.1:5005";
    mockTts.piperVoice = "ru_RU-irina-medium";
    vi.restoreAllMocks();
  });

  afterEach(() => {
    mockSelection.value = {};
  });

  it("uses the provider chosen in the wizard when it is configured", async () => {
    mockSelection.value = { provider: "piper", piperVoice: "ru_RU-ruslan-medium" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));

    expect(isTtsConfigured()).toBe(true);
    await synthesizeSpeech("Привет");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:5005/synthesize");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      text: "Привет",
      voice: "ru_RU-ruslan-medium",
    });
  });

  it("ignores a chosen provider that is no longer configured", () => {
    mockSelection.value = { provider: "gcloud" };
    mockTts.gcloudApiKey = "";
    mockTts.provider = "piper";

    expect(isTtsConfigured()).toBe(true);
  });

  it("uses the selected Gemini 2.5 model and voice with generateContent", async () => {
    mockTts.provider = "gemini";
    mockSelection.value = { geminiModel: "gemini-2.5-pro-preview-tts", geminiVoice: "Puck" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(geminiAudioResponse("audio/L16;codec=pcm;rate=24000", [1, 0, 2, 0]));

    await synthesizeSpeech("Hello");

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/models/gemini-2.5-pro-preview-tts:generateContent");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
      "Puck",
    );
  });

  it("retains retry-after timing from both Gemini HTTP APIs without changing default auth", async () => {
    mockTts.provider = "gemini";
    mockTts.geminiApiKey = "fabricated-primary";
    for (const model of ["gemini-2.5-pro-preview-tts", "gemini-3.8-flash-tts"]) {
      mockSelection.value = { geminiModel: model };
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "retry in 21h29m54s" } }), {
          status: 429,
          headers: { "Retry-After": "77394" },
        }),
      );
      await expect(synthesizeSpeech("Hello")).rejects.toMatchObject({
        status: 429,
        retryAfterSec: 77394,
        retryAfterDate: undefined,
        retryHint: "retry in 21h29m54s",
      });
      expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("x-goog-api-key"))
        .toBe("fabricated-primary");
      fetchMock.mockRestore();
    }
  });

  it.each([
    ["generateContent", "gemini-2.5-pro-preview-tts", "Gemini TTS API returned HTTP 429"],
    ["Interactions", "gemini-3.8-flash-tts", "Gemini Interactions API returned HTTP 429"],
  ])("keeps only safe retry metadata on the %s endpoint", async (_name, model, expectedMessage) => {
    const body = JSON.stringify({ error: { message: "quota for fake-selected-book-key; retry in 21h29m54s" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, { status: 429, headers: { "Retry-After": "77394" } }),
    );
    const error = await synthesizeGeminiSpeech("book chapter", {
      model,
      voice: "Kore",
      apiKeyOverride: "fake-selected-book-key",
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 429, retryAfterSec: 77394, retryHint: "retry in 21h29m54s" });
    expect((error as Error).message).toBe(expectedMessage);
    expect(JSON.stringify(error)).not.toContain("fake-selected-book-key");
    expect(String(error)).not.toContain("quota for");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it("sends the per-call book key on both Gemini endpoints and never the configured primary", async () => {
    mockTts.geminiApiKey = "fake-configured-primary";
    for (const model of ["gemini-2.5-pro-preview-tts", "gemini-3.8-flash-tts"]) {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        model.startsWith("gemini-3")
          ? jsonResponse({ steps: [{ content: [{ mime_type: "audio/wav", data: Buffer.from("RIFFxxxxWAVE").toString("base64") }] }] })
          : geminiAudioResponse("audio/L16;codec=pcm;rate=24000", [1, 0, 2, 0]),
      );
      await synthesizeGeminiSpeech("book chapter", { model, voice: "Puck", apiKeyOverride: "fake-selected-book-key" });
      expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("x-goog-api-key")).toBe("fake-selected-book-key");
      fetchMock.mockRestore();
    }
  });

  it("passes apiKeyOverride through synthesizeSpeech for both Gemini endpoints", async () => {
    mockTts.provider = "gemini";
    mockTts.geminiApiKey = "fake-configured-primary";
    for (const [model, isInteractions] of [
      ["gemini-2.5-pro-preview-tts", false],
      ["gemini-3.8-flash-tts", true],
    ] as const) {
      mockSelection.value = { geminiModel: model, geminiVoice: "Puck" };
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        isInteractions
          ? jsonResponse({ steps: [{ content: [{ mime_type: "audio/wav", data: Buffer.from("RIFFxxxxWAVE").toString("base64") }] }] })
          : geminiAudioResponse("audio/L16;codec=pcm;rate=24000", [1, 0, 2, 0]),
      );
      await synthesizeSpeech("hello world", { apiKeyOverride: "fake-override-key-tts" });
      expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("x-goog-api-key")).toBe("fake-override-key-tts");
      fetchMock.mockRestore();
    }
  });

  it("uses the Interactions API for Gemini 3.x models", async () => {
    mockTts.provider = "gemini";
    mockSelection.value = { geminiModel: "gemini-3.8-flash-tts", geminiVoice: "Kore" };
    const wav = Buffer.from("RIFFxxxxWAVE");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        steps: [{ content: [{ mime_type: "audio/wav", data: wav.toString("base64") }] }],
      }),
    );

    const result = await synthesizeSpeech("Hello");

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      model: "gemini-3.8-flash-tts",
      input: "Hello",
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    expect(result.mimeType).toBe("audio/wav");
    expect(result.buffer.equals(wav)).toBe(true);
  });

  it("throws a provider error when the Interactions API rejects the request", async () => {
    mockTts.provider = "gemini";
    mockSelection.value = { geminiModel: "gemini-3.8-flash-tts" };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "denied" } }), { status: 403 }),
    );

    await expect(synthesizeSpeech("Hello")).rejects.toMatchObject({ status: 403 });
  });
});
