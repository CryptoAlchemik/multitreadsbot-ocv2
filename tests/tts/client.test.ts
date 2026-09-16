import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const mockTts = vi.hoisted(() => ({
  provider: "openai" as "openai" | "gemini" | "gcloud",
  apiUrl: "",
  apiKey: "",
  model: "gpt-4o-mini-tts",
  voice: "alloy",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash-preview-tts",
  geminiVoice: "Kore",
  gcloudApiKey: "",
  gcloudVoice: "ru-RU-Wavenet-A",
  gcloudLanguageCode: "ru-RU",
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

import { isTtsConfigured, synthesizeSpeech } from "../../src/tts/client.js";

describe("isTtsConfigured", () => {
  beforeEach(() => {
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
});