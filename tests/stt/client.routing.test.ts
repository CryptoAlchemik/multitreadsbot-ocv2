import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mocks = vi.hoisted(() => ({
  getSttSettings: vi.fn(),
  transcribeWithGoogle: vi.fn(),
  fetch: vi.fn(),
  stt: { apiUrl: "http://stt.local/v1", apiKey: "local-key", model: "small", language: "" },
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
  },
}));

vi.mock("../../src/settings/manager.js", () => ({
  getSttSettings: mocks.getSttSettings,
}));

vi.mock("../../src/stt/google-transcribe.js", () => ({
  transcribeWithGoogle: mocks.transcribeWithGoogle,
}));

import { transcribeAudio } from "../../src/stt/client.js";

const AUDIO = Buffer.from("OggS");

function settings(provider: "local" | "google") {
  return {
    provider,
    model: "small",
    google: { model: "gemini-3.5-transcribe", mode: "verbatim" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ text: "local text" })));
  mocks.transcribeWithGoogle.mockResolvedValue({ text: "google text" });
});

describe("transcribeAudio provider routing", () => {
  it("sends local provider audio to the OpenAI-compatible endpoint", async () => {
    mocks.getSttSettings.mockReturnValue(settings("local"));

    const result = await transcribeAudio(AUDIO, "voice.oga", { durationSeconds: 5 });

    expect(result).toEqual({ text: "local text" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][0]).toBe("http://stt.local/v1/audio/transcriptions");
    expect(mocks.transcribeWithGoogle).not.toHaveBeenCalled();
  });

  it("routes google provider audio to the Google client and never calls the local endpoint", async () => {
    mocks.getSttSettings.mockReturnValue(settings("google"));

    const result = await transcribeAudio(AUDIO, "voice.oga", { durationSeconds: 5 });

    expect(result).toEqual({ text: "google text" });
    expect(mocks.transcribeWithGoogle).toHaveBeenCalledWith(AUDIO, "voice.oga", {
      model: "gemini-3.5-transcribe",
      mode: "verbatim",
      durationSeconds: 5,
      timeoutMs: 55_000,
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("uses an explicit timeout for google when given", async () => {
    mocks.getSttSettings.mockReturnValue(settings("google"));

    await transcribeAudio(AUDIO, "voice.oga", { durationSeconds: 5, timeoutMs: 7_000 });

    expect(mocks.transcribeWithGoogle.mock.calls[0][2].timeoutMs).toBe(7_000);
  });
});
