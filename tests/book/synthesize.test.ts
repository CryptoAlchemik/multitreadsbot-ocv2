import { beforeEach, describe, expect, it, vi } from "vitest";
import { pcmToWav } from "../../src/tts/client.js";

// Mock chunk.js so the retry ladder's split is deterministic
vi.mock("../../src/book/chunk.js", () => ({
  splitInHalf: vi.fn((text: string) => {
    if (text.length <= 600) return null;
    const mid = Math.floor(text.length / 2);
    return [text.slice(0, mid), text.slice(mid)];
  }),
}));

// Keep 429 cooldown writes in a per-run temp directory, never the app-home file.
vi.mock("../../src/book/key-gate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/key-gate.js")>();
  const { KeyCooldownStore } = await import("../../src/book/key-cooldown-store.js");
  const { mkdtempSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(os.tmpdir(), "synth-cooldowns-"));
  const store = new KeyCooldownStore(path.join(dir, "book-key-cooldowns.json"));
  return { ...actual, keyStore: () => store };
});

// Mock synthesizeGeminiSpeech from tts/client.js
vi.mock("../../src/tts/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/tts/client.js")>();
  return {
    ...actual,
    synthesizeGeminiSpeech: vi.fn(),
  };
});

import { splitInHalf } from "../../src/book/chunk.js";
import { synthesizeGeminiSpeech, TtsProviderError } from "../../src/tts/client.js";
import { BookSynthesisError, synthesizeSubChunk } from "../../src/book/synthesize.js";
import { BookGeminiKeyCoolingError } from "../../src/book/key-gate.js";

function makeWavOfDuration(seconds: number): Buffer {
  const sampleRate = 24000;
  const numSamples = Math.round(seconds * sampleRate);
  const pcm = Buffer.alloc(numSamples * 2, 0);
  return pcmToWav(pcm, sampleRate);
}

describe("synthesizeSubChunk", () => {
  beforeEach(() => {
    vi.mocked(splitInHalf).mockImplementation((text: string) => {
      if (text.length <= 600) return null;
      const mid = Math.floor(text.length / 2);
      return [text.slice(0, mid), text.slice(mid)];
    });
  });

  it("returns one validated WAV for a sub-chunk", async () => {
    // 300 chars / 15 chars/sec = 20 seconds expected. 75% = 15s.
    const text = "A".repeat(300);
    const wav = makeWavOfDuration(20);
    vi.mocked(synthesizeGeminiSpeech).mockResolvedValue(wav);

    const result = await synthesizeSubChunk(text, { model: "gemini-3.8-flash-tts", voice: "Puck" });

    expect(result.wav).toBe(wav);
    expect(result.retries).toBe(0);
    expect(result.fallbackUsed).toBe(false);
    expect(result.durationSec).toBeCloseTo(20, 1);
  });

  it("detects truncation and retries with backoff", async () => {
    // 300 chars -> 20s expected, >=15s required.
    const text = "A".repeat(300);
    const truncatedWav = makeWavOfDuration(5); // Only 5s -> truncated!
    const validWav = makeWavOfDuration(20);

    const sleepCalls: number[] = [];
    const fakeSleep = vi.fn(async (ms: number) => {
      sleepCalls.push(ms);
    });

    vi.mocked(synthesizeGeminiSpeech)
      .mockResolvedValueOnce(truncatedWav)
      .mockResolvedValueOnce(validWav);

    const result = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
      sleepFn: fakeSleep,
    });

    expect(result.retries).toBe(1);
    expect(result.fallbackUsed).toBe(false);
    expect(sleepCalls).toEqual([2000]); // 2s backoff on 1st retry
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(2);
  });

  it("stops at the first 429 with no same-key retry, split, or fallback", async () => {
    const text = "A".repeat(300);
    const sleepCalls: number[] = [];
    const fakeSleep = vi.fn(async (ms: number) => {
      sleepCalls.push(ms);
    });

    vi.mocked(synthesizeGeminiSpeech).mockRejectedValue(
      new TtsProviderError("Gemini TTS API returned HTTP 429", 429, "quota", 17),
    );

    const error = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
      sleepFn: fakeSleep,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BookGeminiKeyCoolingError);
    expect(sleepCalls).toEqual([]);
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(1);
  });

  it("allows short fragments (headings, roman numerals) without false truncation", async () => {
    const text = "Chapter I. * * *"; // ~9 meaningful chars (< 150)
    const wav = makeWavOfDuration(0.5); // 0.5s >= 0.2s minimum
    vi.mocked(synthesizeGeminiSpeech).mockResolvedValue(wav);

    const result = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
    });

    expect(result.retries).toBe(0);
    expect(result.durationSec).toBeCloseTo(0.5, 1);
  });

  it("rejects audio shorter than 0.2s for short fragments", async () => {
    const text = "Chapter I";
    const wav = makeWavOfDuration(0.1); // 0.1s < 0.2s -> too short
    vi.mocked(synthesizeGeminiSpeech).mockResolvedValue(wav);

    await expect(
      synthesizeSubChunk(text, {
        model: "gemini-3.8-flash-tts",
        voice: "Puck",
        sleepFn: vi.fn(),
      }),
    ).rejects.toThrow(BookSynthesisError);
  });

  it("splits in half when retries are exhausted", async () => {
    // 800 chars -> split into two 400-char pieces
    const text = "A".repeat(800);
    const failError = new Error("500 Internal Server Error");
    const halfWav = makeWavOfDuration(30);

    const sleepCalls: number[] = [];
    const fakeSleep = vi.fn(async (ms: number) => {
      sleepCalls.push(ms);
    });

    // 800-char attempt fails 3 times (initial + 2 retries)
    // Then splits into two 400-char chunks which both succeed
    vi.mocked(synthesizeGeminiSpeech)
      .mockRejectedValueOnce(failError)
      .mockRejectedValueOnce(failError)
      .mockRejectedValueOnce(failError)
      .mockResolvedValueOnce(halfWav)
      .mockResolvedValueOnce(halfWav);

    const result = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
      sleepFn: fakeSleep,
    });

    expect(result.retries).toBe(2);
    expect(result.fallbackUsed).toBe(false);
    expect(sleepCalls).toEqual([2000, 5000]); // 2s then 5s
    expect(splitInHalf).toHaveBeenCalledWith(text);
  });

  it("uses fallback model as last resort when split is not possible", async () => {
    // 500 chars (cannot split because <= 600)
    const text = "A".repeat(500);
    const failError = new Error("Persistent 503 error");
    const fallbackWav = makeWavOfDuration(40);

    const fakeSleep = vi.fn(async () => {});

    // 3 failures with primary model, then success with fallback model
    vi.mocked(synthesizeGeminiSpeech)
      .mockRejectedValueOnce(failError)
      .mockRejectedValueOnce(failError)
      .mockRejectedValueOnce(failError)
      .mockResolvedValueOnce(fallbackWav);

    const result = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
      sleepFn: fakeSleep,
    });

    expect(result.fallbackUsed).toBe(true);
    // Verify fallback model was called
    const calls = vi.mocked(synthesizeGeminiSpeech).mock.calls;
    expect(calls[calls.length - 1][1].model).toBe("gemini-3.8-flash-lite-tts");
  });

  it("throws BookSynthesisError when all retries and fallback fail", async () => {
    const text = "A".repeat(500);
    const failError = new Error("Unrecoverable failure");
    const fakeSleep = vi.fn(async () => {});

    vi.mocked(synthesizeGeminiSpeech).mockRejectedValue(failError);

    await expect(
      synthesizeSubChunk(text, {
        model: "gemini-3.8-flash-tts",
        voice: "Puck",
        sleepFn: fakeSleep,
      }),
    ).rejects.toThrow(BookSynthesisError);
  });

  it("stops at RATE_LIMIT after the bounded 429 wait, without split or fallback", async () => {
    // 800 chars is splittable, so a split would otherwise run after the retries.
    const text = "A".repeat(800);
    const rateLimit = new TtsProviderError("Gemini TTS API returned HTTP 429: quota", 429, "quota", 5);
    const fakeSleep = vi.fn(async () => {});
    vi.mocked(splitInHalf).mockClear();
    vi.mocked(synthesizeGeminiSpeech).mockReset();
    vi.mocked(synthesizeGeminiSpeech).mockRejectedValue(rateLimit);

    const error = await synthesizeSubChunk(text, {
      model: "gemini-3.8-flash-tts",
      voice: "Puck",
      sleepFn: fakeSleep,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(BookGeminiKeyCoolingError);
    // A 429 is quota: one request only, no retry ladder, no split, no fallback model.
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(1);
    expect(vi.mocked(synthesizeGeminiSpeech).mock.calls.every(([, opts]) => opts.model === "gemini-3.8-flash-tts")).toBe(true);
    expect(splitInHalf).not.toHaveBeenCalled();
  });

  it("aborts when AbortSignal is signaled", async () => {
    const text = "A".repeat(300);
    const controller = new AbortController();
    controller.abort();

    await expect(
      synthesizeSubChunk(text, {
        model: "gemini-3.8-flash-tts",
        voice: "Puck",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "ABORTED" });
  });
});
