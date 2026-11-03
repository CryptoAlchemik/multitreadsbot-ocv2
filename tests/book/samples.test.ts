import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pcmToWav } from "../../src/tts/client.js";

// Mock synthesizeGeminiSpeech
vi.mock("../../src/tts/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/tts/client.js")>();
  return {
    ...actual,
    synthesizeGeminiSpeech: vi.fn(),
  };
});

import { synthesizeGeminiSpeech } from "../../src/tts/client.js";
import {
  ensureVoiceSamplesSent,
  getSamplesStatus,
  initBookSamplesState,
  SAMPLE_TEXT_EN,
  SAMPLE_TEXT_RU,
  setSamplesAudioCacheDirForTest,
} from "../../src/book/samples.js";

function makeWav(): Buffer {
  const sampleRate = 24000;
  // 0.1 sec of audio
  const pcm = Buffer.alloc(2400 * 2, 0);
  return pcmToWav(pcm, sampleRate);
}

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

  it("reports all voices missing initially, then sent once completed", async () => {
    const statusBefore = await getSamplesStatus(12345, "gemini-3.8-flash-tts");
    expect(statusBefore.sentVoices).toEqual([]);
    expect(statusBefore.missingVoices.length).toBeGreaterThan(0);

    const mockApi = {
      sendVoice: vi.fn().mockResolvedValue({
        message_id: 101,
        voice: { file_id: "file_voice_101" },
      }),
    };

    const result = await ensureVoiceSamplesSent(
      mockApi as never,
      12345,
      "gemini-3.8-flash-tts",
      {
        voices: ["Kore"],
        sleepFn: vi.fn().mockResolvedValue(undefined),
      },
    );

    expect(result.sent).toEqual(["Kore"]);
    expect(result.skipped).toEqual([]);
    expect(result.dmBlocked).toBe(false);

    const statusAfter = await getSamplesStatus(12345, "gemini-3.8-flash-tts");
    expect(statusAfter.sentVoices).toContain("Kore");
    expect(statusAfter.missingVoices).not.toContain("Kore");
  });

  it("skips voices already recorded as sent without re-synthesizing", async () => {
    const mockApi = {
      sendVoice: vi.fn().mockResolvedValue({
        message_id: 101,
        voice: { file_id: "file_kore" },
      }),
    };

    const sleepFn = vi.fn().mockResolvedValue(undefined);

    // First send
    await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
      sleepFn,
    });
    expect(mockApi.sendVoice).toHaveBeenCalledTimes(1);
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(1);

    // Second call: should skip Kore
    const result2 = await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
      sleepFn,
    });

    expect(result2.skipped).toEqual(["Kore"]);
    expect(result2.sent).toEqual([]);
    // Should NOT have called sendVoice or synthesizeGeminiSpeech again
    expect(mockApi.sendVoice).toHaveBeenCalledTimes(1);
    expect(synthesizeGeminiSpeech).toHaveBeenCalledTimes(1);
  });

  it("resends by file_id when force option is set", async () => {
    const mockApi = {
      sendVoice: vi.fn().mockResolvedValue({
        message_id: 102,
        voice: { file_id: "file_kore_cached" },
      }),
    };

    const sleepFn = vi.fn().mockResolvedValue(undefined);

    // Initial send
    await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
      sleepFn,
    });

    // Force resend: should send file_kore_cached directly without synthesis
    vi.mocked(synthesizeGeminiSpeech).mockClear();
    mockApi.sendVoice.mockClear();

    const result = await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
      force: true,
      sleepFn,
    });

    expect(result.sent).toEqual(["Kore"]);
    expect(synthesizeGeminiSpeech).not.toHaveBeenCalled();
    expect(mockApi.sendVoice).toHaveBeenCalledWith(
      12345,
      "file_kore_cached",
      expect.objectContaining({ caption: expect.stringContaining("Kore") }),
    );
  });

  it("keys samples state per user+model+voice and reports missing voices when switching model", async () => {
    const mockApi = {
      sendVoice: vi.fn().mockResolvedValue({
        message_id: 201,
        voice: { file_id: "file_kore_m1" },
      }),
    };
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    // Send Kore for model 1
    await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
      sleepFn,
    });

    // Model 1 has Kore
    const statusM1 = await getSamplesStatus(12345, "gemini-3.8-flash-tts");
    expect(statusM1.sentVoices).toContain("Kore");

    // Model 2 does NOT have Kore yet
    const statusM2 = await getSamplesStatus(12345, "gemini-2.5-flash-tts");
    expect(statusM2.sentVoices).not.toContain("Kore");
    expect(statusM2.missingVoices).toContain("Kore");

    // Send Kore for model 2
    mockApi.sendVoice.mockResolvedValueOnce({
      message_id: 202,
      voice: { file_id: "file_kore_m2" },
    });
    const resultM2 = await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-2.5-flash-tts", {
      voices: statusM2.missingVoices.filter((v) => v === "Kore"),
      sleepFn,
    });
    expect(resultM2.sent).toEqual(["Kore"]);

    // Now both models have Kore in state
    const statusM2After = await getSamplesStatus(12345, "gemini-2.5-flash-tts");
    expect(statusM2After.sentVoices).toContain("Kore");
  });

  it("handles DM blocked (403) by stopping and setting dmBlocked=true", async () => {
    const mockApi = {
      sendVoice: vi.fn().mockRejectedValue({
        error_code: 403,
        description: "Forbidden: bot was blocked by the user",
      }),
    };

    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const result = await ensureVoiceSamplesSent(mockApi as never, 12345, "gemini-3.8-flash-tts", {
      voices: ["Kore", "Puck"],
      sleepFn,
    });

    expect(result.dmBlocked).toBe(true);
    expect(result.sent).toEqual([]);
    expect(result.failed).toEqual([{ voice: "Kore", reason: "DM blocked" }]);
    // Should stop immediately and not attempt Puck
    expect(mockApi.sendVoice).toHaveBeenCalledTimes(1);

    // Kore should NOT be marked as sent
    const status = await getSamplesStatus(12345, "gemini-3.8-flash-tts");
    expect(status.sentVoices).not.toContain("Kore");
  });
});
