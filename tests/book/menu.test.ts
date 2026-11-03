import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildBookMenuKeyboard,
  buildBookMenuText,
  formatModelLabel,
  getDefaultModel,
  getDefaultVoice,
  checkAndSendSamples,
} from "../../src/book/menu.js";
import { GEMINI_TTS_MODELS, GEMINI_TTS_VOICES } from "../../src/tts/selection.js";
import type { StoredBookState } from "../../src/book/progress.js";

vi.mock("../../src/book/samples.js", () => ({
  getSamplesStatus: vi.fn().mockResolvedValue({ userId: 42, sentVoices: [], missingVoices: ["Kore"] }),
  ensureVoiceSamplesSent: vi.fn().mockResolvedValue({
    sent: ["Kore"],
    skipped: [],
    failed: [],
    dmBlocked: false,
  }),
}));

import { getSamplesStatus, ensureVoiceSamplesSent } from "../../src/book/samples.js";

describe("book menu", () => {
  const sampleBook: StoredBookState = {
    id: "testbook123",
    chatId: -1001,
    threadId: 2,
    userId: 42,
    title: "War and Peace",
    format: "epub",
    sourcePath: "/tmp/book.epub",
    voice: {
      provider: "gemini",
      model: "gemini-3.8-flash-tts",
      voice: "Kore",
    },
    chapters: [
      { index: 0, title: "Chapter 1", charCount: 5000, status: "pending" },
      { index: 1, title: "Chapter 2", charCount: 6000, status: "pending" },
    ],
    nextChapterIndex: 0,
    awaitingContinue: false,
    updatedAt: Date.now(),
  };

  it("selects default Gemini model and voice", () => {
    expect(getDefaultModel()).toBeDefined();
    expect(GEMINI_TTS_MODELS).toContain(getDefaultModel());
    expect(getDefaultVoice()).toBeDefined();
    expect(GEMINI_TTS_VOICES).toContain(getDefaultVoice());
  });

  it("formats model label with checkmark when selected", () => {
    expect(formatModelLabel("gemini-3.8-flash-tts", true)).toContain("✅");
    expect(formatModelLabel("gemini-3.8-flash-tts", false)).not.toContain("✅");
  });

  it("builds keyboard where EVERY callback data string is <= 64 bytes", () => {
    const kb = buildBookMenuKeyboard(sampleBook);
    const rows = kb.inline_keyboard;

    let totalButtons = 0;
    for (const row of rows) {
      for (const btn of row) {
        totalButtons += 1;
        expect("callback_data" in btn).toBe(true);
        if ("callback_data" in btn) {
          const byteLen = Buffer.byteLength(btn.callback_data, "utf8");
          expect(byteLen).toBeLessThanOrEqual(64);
        }
      }
    }
    expect(totalButtons).toBeGreaterThan(10);
  });

  it("builds menu text with different samples status", () => {
    const textChecking = buildBookMenuText(sampleBook, { samplesPending: true });
    expect(textChecking).toContain("War and Peace");

    const textBlocked = buildBookMenuText(sampleBook, { dmBlocked: true });
    expect(textBlocked).toContain("War and Peace");

    const textSent = buildBookMenuText(sampleBook, { samplesPending: false, dmBlocked: false });
    expect(textSent).toContain("War and Peace");
  });

  beforeEach(() => {
    vi.mocked(getSamplesStatus).mockResolvedValue({
      userId: 42,
      sentVoices: [],
      missingVoices: ["Kore"],
    });
    vi.mocked(ensureVoiceSamplesSent).mockResolvedValue({
      sent: ["Kore"],
      skipped: [],
      failed: [],
      dmBlocked: false,
    });
  });

  it("calls checkAndSendSamples and returns dmBlocked status", async () => {
    const api = {} as any;
    const res = await checkAndSendSamples(api, 42, "gemini-3.8-flash-tts");
    expect(getSamplesStatus).toHaveBeenCalledWith(42, "gemini-3.8-flash-tts");
    expect(ensureVoiceSamplesSent).toHaveBeenCalledWith(api, 42, "gemini-3.8-flash-tts", {
      voices: ["Kore"],
    });
    expect(res.dmBlocked).toBe(false);
  });
});
