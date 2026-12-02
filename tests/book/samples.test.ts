import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pcmToWav, TtsProviderError } from "../../src/tts/client.js";
import { GEMINI_TTS_VOICES } from "../../src/tts/selection.js";

// Mock synthesizeGeminiSpeech
vi.mock("../../src/tts/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/tts/client.js")>();
  return {
    ...actual,
    synthesizeGeminiSpeech: vi.fn(),
  };
});

import { synthesizeGeminiSpeech } from "../../src/tts/client.js";

// Real Opus encoding spawns ffmpeg, which CI runners do not provide; sample tests do not assert Opus bytes.
vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn(async () => Buffer.from("OggS\0 sample-ogg", "ascii")) };
});

import {
  ensureVoiceSamplesSent,
  getSamplesStatus,
  initBookSamplesState,
  SAMPLE_TEXT_EN,
  SAMPLE_TEXT_RU,
  setSamplesAudioCacheDirForTest,
} from "../../src/book/samples.js";

const MODEL = "gemini-3.8-flash-tts";
const USER = 12345;

function makeWav(): Buffer {
  const sampleRate = 24000;
  // 0.1 sec of audio
  const pcm = Buffer.alloc(2400 * 2, 0);
  return pcmToWav(pcm, sampleRate);
}

function makeApi() {
  let nextMessageId = 100;
  return {
    sendVoice: vi.fn().mockImplementation(async (_chatId: number, file: { filename?: string }) => {
      nextMessageId += 1;
      const voice = String(file.filename ?? "").replace(/\.ogg$/, "");
      return { message_id: nextMessageId, voice: { file_id: `file_${voice}` } };
    }),
  };
}

const noSleep = vi.fn().mockResolvedValue(undefined);

describe("book samples", () => {
  let tmpDir: string;
  let stateFile: string;
  let audioCacheDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-samples-test-"));
    stateFile = path.join(tmpDir, "book-samples.json");
    audioCacheDir = path.join(tmpDir, "audio-cache");
    initBookSamplesState(stateFile);
    setSamplesAudioCacheDirForTest(audioCacheDir);
    vi.mocked(synthesizeGeminiSpeech).mockResolvedValue(makeWav());
  });

  it("exports Russian and English literary sample texts", () => {
    expect(SAMPLE_TEXT_RU.length).toBeGreaterThan(50);
    expect(SAMPLE_TEXT_EN.length).toBeGreaterThan(50);
  });

  it("reports all voices missing initially, then sent once delivered", async () => {
    const before = await getSamplesStatus(USER);
    expect(before.sentVoices).toEqual([]);
    expect(before.missingVoices).toEqual([...GEMINI_TTS_VOICES]);

    const api = makeApi();
    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep });

    expect(result.sent).toEqual([...GEMINI_TTS_VOICES]);
    expect(result.failed).toEqual([]);
    expect(result.dmBlocked).toBe(false);

    const after = await getSamplesStatus(USER);
    expect(after.missingVoices).toEqual([]);
  });

  it("delivers each voice exactly once when called concurrently (in-flight lock)", async () => {
    const api = makeApi();
    const [a, b, c] = await Promise.all([
      ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep }),
      ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep }),
      ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep }),
    ]);

    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(api.sendVoice).toHaveBeenCalledTimes(GEMINI_TTS_VOICES.length);
    const sentCaptions = api.sendVoice.mock.calls.map((call) => call[2]?.caption as string);
    expect(new Set(sentCaptions).size).toBe(GEMINI_TTS_VOICES.length);
  });

  it("does not resend voices that were already delivered", async () => {
    const api = makeApi();
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn });
    const callsAfterFirst = api.sendVoice.mock.calls.length;
    vi.mocked(synthesizeGeminiSpeech).mockClear();

    const second = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn });

    expect(second.sent).toEqual([]);
    expect(second.skipped).toEqual([...GEMINI_TTS_VOICES]);
    expect(api.sendVoice.mock.calls.length).toBe(callsAfterFirst);
    expect(synthesizeGeminiSpeech).not.toHaveBeenCalled();
  });

  it("does not resend voices delivered under another Gemini model", async () => {
    const api = makeApi();
    await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep });
    const callsAfterFirst = api.sendVoice.mock.calls.length;

    const other = await ensureVoiceSamplesSent(api as never, USER, "gemini-2.5-flash-tts", {
      sleepFn: noSleep,
    });

    expect(other.sent).toEqual([]);
    expect(api.sendVoice.mock.calls.length).toBe(callsAfterFirst);
  });

  it("honours the old state format (user -> model -> voice) and treats any model entry as delivered", async () => {
    const legacy = {
      [String(USER)]: {
        "gemini-2.5-flash-tts": {
          Kore: { messageId: 7, fileId: "file_kore_old", sentAt: 1 },
          Puck: { messageId: 8, fileId: "file_puck_old", sentAt: 2 },
        },
      },
    };
    fs.writeFileSync(stateFile, JSON.stringify(legacy), "utf8");
    initBookSamplesState(stateFile);

    const status = await getSamplesStatus(USER);
    expect(status.sentVoices).toEqual(["Kore", "Puck"]);

    const api = makeApi();
    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep });

    expect(result.skipped).toEqual(["Kore", "Puck"]);
    expect(api.sendVoice).toHaveBeenCalledTimes(GEMINI_TTS_VOICES.length - 2);
    const persisted = JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<string, unknown>;
    expect(Object.keys(persisted[String(USER)] as object)).toEqual(
      expect.arrayContaining(["gemini-2.5-flash-tts", MODEL]),
    );
  });

  it("persists each voice with the Telegram message_id it received", async () => {
    const api = makeApi();

    await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep });

    const persisted = JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<
      string,
      Record<string, Record<string, { messageId: number; fileId: string }>>
    >;
    const kore = persisted[String(USER)][MODEL].Kore;
    expect(kore.messageId).toBe(101);
    expect(kore.fileId).toBe("file_Kore");
  });

  it("honours Telegram retry_after on sendVoice and then delivers the voice", async () => {
    const api = makeApi();
    api.sendVoice.mockRejectedValueOnce({ parameters: { retry_after: 3 } });
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn });

    expect(result.sent).toEqual([...GEMINI_TTS_VOICES]);
    expect(sleepFn).toHaveBeenCalledWith(3_100);
    // The synthesized voice is reused on the retry, so TTS is called once per voice.
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(GEMINI_TTS_VOICES.length);
  });

  it("waits and retries the same voice on TTS 429, then delivers all voices", async () => {
    const wav = makeWav();
    vi.mocked(synthesizeGeminiSpeech)
      .mockRejectedValueOnce(
        new TtsProviderError("Gemini TTS API returned HTTP 429: Please retry in 17s", 429, "Please retry in 17s"),
      )
      .mockResolvedValue(wav);
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const api = makeApi();

    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn });

    expect(result.sent).toEqual([...GEMINI_TTS_VOICES]);
    expect(result.failed).toEqual([]);
    expect(sleepFn).toHaveBeenCalledWith(17_000);
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(GEMINI_TTS_VOICES.length + 1);
  });

  it("uses Retry-After seconds from the TTS error before the default wait", async () => {
    vi.mocked(synthesizeGeminiSpeech)
      .mockRejectedValueOnce(new TtsProviderError("HTTP 429", 429, "quota", 9))
      .mockResolvedValue(makeWav());
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    await ensureVoiceSamplesSent(makeApi() as never, USER, MODEL, { sleepFn });

    expect(sleepFn).toHaveBeenCalledWith(9_000);
  });

  it("pauses the run after repeated 429 and records the failure without marking the voice sent", async () => {
    vi.mocked(synthesizeGeminiSpeech).mockRejectedValue(
      new TtsProviderError("Gemini TTS API returned HTTP 429: quota", 429, "quota"),
    );
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const result = await ensureVoiceSamplesSent(makeApi() as never, USER, MODEL, { sleepFn });

    expect(result.sent).toEqual([]);
    expect(result.failed).toEqual([{ voice: GEMINI_TTS_VOICES[0], reason: "rate limited" }]);
    expect((await getSamplesStatus(USER)).sentVoices).toEqual([]);
  });

  it("paces the next Telegram send after a failed voice send, not only after success", async () => {
    const api = makeApi();
    api.sendVoice
      .mockRejectedValueOnce(new Error("Bad Request: voice too large"))
      .mockImplementation(async (_chatId: number, file: { filename?: string }) => ({
        message_id: 500,
        voice: { file_id: `file_${String(file.filename).replace(/\.ogg$/, "")}` },
      }));
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn });

    expect(result.failed).toEqual([{ voice: GEMINI_TTS_VOICES[0], reason: "Bad Request: voice too large" }]);
    expect(sleepFn).toHaveBeenCalledWith(1100);
    expect(sleepFn.mock.calls.filter(([ms]) => ms === 1100).length).toBe(GEMINI_TTS_VOICES.length);
  });

  it("handles DM blocked (403) by stopping and setting dmBlocked=true", async () => {
    const api = {
      sendVoice: vi.fn().mockRejectedValue({
        error_code: 403,
        description: "Forbidden: bot was blocked by the user",
      }),
    };

    const result = await ensureVoiceSamplesSent(api as never, USER, MODEL, { sleepFn: noSleep });

    expect(result.dmBlocked).toBe(true);
    expect(result.sent).toEqual([]);
    expect(result.failed).toEqual([{ voice: GEMINI_TTS_VOICES[0], reason: "DM blocked" }]);
    expect(api.sendVoice).toHaveBeenCalledTimes(1);
    expect((await getSamplesStatus(USER)).sentVoices).not.toContain(GEMINI_TTS_VOICES[0]);
  });
});
