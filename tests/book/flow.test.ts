import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { GrammyError, HttpError } from "grammy";
import { runBookFlow, abortBookFlow, isBookFlowRunning, formatDuration, publishBookAlbums } from "../../src/book/flow.js";
import { saveBook, resetBookProgressState, getBook, getBookDataDir, initBookProgressState, flushBookProgressState, resumeRunningBooks } from "../../src/book/progress.js";
import * as bookProgress from "../../src/book/progress.js";
import { pcmToWav } from "../../src/tts/client.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/book/synthesize.js", () => {
  class BookSynthesisError extends Error {
    code?: string;
    constructor(message: string, code?: string) {
      super(message);
      this.name = "BookSynthesisError";
      this.code = code;
    }
  }
  return {
    synthesizeSubChunk: vi.fn(),
    BookSynthesisError,
  };
});

import { synthesizeSubChunk, BookSynthesisError } from "../../src/book/synthesize.js";
import { BookSynthesisError as ValidatedBookSynthesisError } from "../../src/book/synth-validate.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import { deliverTranslatedBookAlbum, deliverTranslatedChapterAudio } from "../../src/book/chapter-delivery.js";
import { translatedChapterCacheIdentity, translationSourceHash } from "../../src/book/translation.js";
import { convertAudio } from "../../src/tts/audio-converter.js";
import { InputFile } from "grammy";

vi.mock("../../src/opencode/one-shot.js", () => ({ runOneShotPrompt: vi.fn() }));
vi.mock("../../src/book/artifact-explain.js", () => ({
  explainArtifact: vi.fn(async () => ({ explanation: "The chart explained.", textOnly: false, model: { providerID: "p", modelID: "m" } })),
}));
const generateText = vi.hoisted(() => vi.fn());
vi.mock("../../src/server/client-scope.js", () => ({
  getClientForScope: vi.fn(async () => ({ serverId: "default", client: { generate: { text: generateText } } })),
}));
vi.mock("../../src/tts/audio-converter.js", () => ({
  convertAudio: vi.fn(async () => ({ buffer: Buffer.from("m4a"), filename: "assistant-reply.m4a", mimeType: "audio/mp4" })),
}));

const validTestOgg = fsSync.readFileSync(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));

// ffmpeg encoding of minutes of audio is too slow for unit tests; the Opus bytes are not asserted.
vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn() };
});

// Real Ogg validation spawns ffmpeg, which CI runners do not provide; tests keep the OggS header check.
vi.mock("../../src/book/chapter-audio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/chapter-audio.js")>();
  return { ...actual, isValidOggAudio: vi.fn(async (ogg: Buffer) => ogg.equals(validTestOgg)) };
});

const CHARS_PER_SECOND = 15;

/** A 24 kHz mono WAV whose duration matches what the text should take to speak. */
function wavForText(text: string): { wav: Buffer; durationSec: number } {
  const durationSec = text.length / CHARS_PER_SECOND;
  const pcm = Buffer.alloc(Math.round(durationSec * 24000) * 2, 0);
  return { wav: pcmToWav(pcm, 24000), durationSec };
}

function okSubChunk(text: string) {
  const { wav, durationSec } = wavForText(text);
  return { wav, durationSec, retries: 0, fallbackUsed: false };
}

describe("book flow", () => {
  const bookId = "flow_test_book";
  useIsolatedScratchDir();
  let bookDir: string;

  beforeEach(async () => {
    resetBookProgressState();
    initBookProgressState(path.join(getBookDataDir(bookId), "book-state.json"));
    vi.clearAllMocks();

    bookDir = getBookDataDir(bookId);
    await fs.mkdir(path.join(bookDir, "chapters"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Short chapter text", "utf8");
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-1.txt"), "Second chapter text", "utf8");

    vi.mocked(synthesizeSubChunk).mockImplementation(async (text) => okSubChunk(text));
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);
  });

  function makeApi() {
    return {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
      sendAudio: vi.fn().mockResolvedValue({ message_id: 200, audio: { file_id: "file-200" } }),
      sendMediaGroup: vi.fn().mockResolvedValue([]),
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Parameters<typeof runBookFlow>[0];
  }

  function saveSingleChapterBook(overrides: Partial<Parameters<typeof saveBook>[0]> = {}) {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Flow Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
      ...overrides,
    });
  }

  function audioCaptions(api: { sendAudio: ReturnType<typeof vi.fn> }): string[] {
    return api.sendAudio.mock.calls.map((call) => String(call[2].caption));
  }

  it("formats duration correctly", () => {
    expect(formatDuration(45)).toBe("0:45");
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(3665)).toBe("1:01:05");
  });

  it("sanitizes Markdown chapter text before synthesis without voicing the metadata title twice", async () => {
    saveSingleChapterBook({
      format: "markdown",
      chapters: [{ index: 0, title: "Opening", charCount: 28, status: "pending" }],
    });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "# Opening\n\n**Read this**.", "utf8");
    const api = makeApi();

    await runBookFlow(api, bookId);

    expect(vi.mocked(synthesizeSubChunk).mock.calls.map(([text]) => text).join("\n\n")).toBe("Opening\n\nRead this.");
    expect(api.sendAudio.mock.calls[0]?.[2].caption).toContain("Opening");
  });
  it("synthesizes and sends translated narration when translation is enabled", async () => {
    generateText.mockResolvedValue({ text: "Русский перевод главы" });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Source chapter text", "utf8");
    saveSingleChapterBook({ translationEnabled: true, translatorModel: { providerID: "translator", modelID: "selected" } });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalledWith(-100, expect.anything(), expect.objectContaining({
      caption: expect.stringContaining("Flow Book"),
    }));
    expect(synthesizeSubChunk).toHaveBeenCalledWith("Русский перевод главы", expect.anything());
    expect(api.sendAudio).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)?.translatedChapters?.[0]).toMatchObject({ translatedText: "Русский перевод главы", model: { providerID: "translator", modelID: "selected" }, state: "complete", sentGroups: [0] });
  });

  it("narrates the original first for an old book state without the order field", async () => {
    saveSingleChapterBook();

    await runBookFlow(makeApi(), bookId);

    expect(generateText).not.toHaveBeenCalled();
    expect(synthesizeSubChunk).toHaveBeenCalledWith("Short chapter text", expect.anything());
    expect(getBook(bookId)?.translationEnabled).toBeUndefined();
  });

  it("after a switch to translate-first translates the next chapter before narrating it and keeps delivered chapters", async () => {
    generateText.mockResolvedValue({ text: "Перевод второй главы" });
    saveSingleChapterBook({
      translationEnabled: true,
      translatorModel: { providerID: "translator", modelID: "selected" },
      nextChapterIndex: 1,
      status: "paused",
      awaitingContinue: true,
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "done" },
        { index: 1, title: "Chapter 2", charCount: 19, status: "pending" },
      ],
    });

    await runBookFlow(makeApi(), bookId);

    const narrated = vi.mocked(synthesizeSubChunk).mock.calls.map(([text]) => text);
    expect(narrated).toEqual(["Перевод второй главы"]);
    expect(generateText.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(synthesizeSubChunk).mock.invocationCallOrder[0]!);
    expect(getBook(bookId)?.chapters.map((chapter) => chapter.status)).toEqual(["done", "done"]);
    expect(getBook(bookId)?.translatedChapters?.[0]).toBeUndefined();
  });

  it("offers the order switch in the next-chapter prompt", async () => {
    saveSingleChapterBook({
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "pending" },
        { index: 1, title: "Chapter 2", charCount: 19, status: "pending" },
      ],
    });
    const api = makeApi();

    await runBookFlow(api, bookId);

    const markups = api.sendMessage.mock.calls.map((call) => JSON.stringify(call[2]?.reply_markup ?? {}));
    expect(markups.some((markup) => markup.includes(`book:${bookId}:order`))).toBe(true);
  });

  it("publishes the original final album before offering the remaining translation", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    await fs.writeFile(path.join(bookDir, "audio", "ch1-full.ogg"), validTestOgg);
    saveSingleChapterBook({
      postVoicingTranslationEnabled: true,
      nextChapterIndex: 2,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }, { index: 1, title: "Chapter 2", charCount: 18, status: "done" }],
    });
    const convertedM4a = [Buffer.from("m4a-chapter-1"), Buffer.from("m4a-chapter-2")];
    vi.mocked(convertAudio)
      .mockResolvedValueOnce({ buffer: convertedM4a[0]!, filename: "assistant-reply.m4a", mimeType: "audio/mp4" })
      .mockResolvedValueOnce({ buffer: convertedM4a[1]!, filename: "assistant-reply.m4a", mimeType: "audio/mp4" });
    const api = makeApi();
    const events: string[] = [];
    api.sendMediaGroup.mockImplementation(async () => { events.push("original album"); return []; });
    api.sendMessage.mockImplementation(async () => { events.push("message"); return { message_id: 100 }; });

    await runBookFlow(api, bookId);

    expect(events[0]).toBe("original album");
    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    const albumItems = api.sendMediaGroup.mock.calls[0]?.[1] as unknown as { type: string; title: string; media: unknown }[];
    expect(albumItems.map((item) => item.type)).toEqual(["audio", "audio"]);
    expect(albumItems.map((item) => item.title)).toEqual(["Chapter 1", "Chapter 2"]);
    expect(albumItems.map((item) => item.media)).toEqual([expect.any(InputFile), expect.any(InputFile)]);
    expect(albumItems.map((item) => (item.media as InputFile).filename)).toEqual([expect.stringMatching(/\.m4a$/), expect.stringMatching(/\.m4a$/)]);
    expect(albumItems.map((item) => (item.media as InputFile).fileData)).toEqual(convertedM4a);
    expect(vi.mocked(convertAudio)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(convertAudio).mock.calls.map(([, inputMime, target]) => [inputMime, target])).toEqual([["audio/ogg", "m4a"], ["audio/ogg", "m4a"]]);
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completed");
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0]?.[2]).toMatchObject({ reply_markup: expect.anything(), message_thread_id: 50 });
  });

  it("recovers the original album before the translated follow-up from publishing state", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    await fs.writeFile(path.join(bookDir, "audio", "ch1-full.ogg"), validTestOgg);
    saveSingleChapterBook({
      postVoicingTranslationEnabled: true,
      nextChapterIndex: 2,
      finalAlbumPhase: "publishing_final_album",
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }, { index: 1, title: "Chapter 2", charCount: 18, status: "done" }],
    });
    const api = makeApi();
    const events: string[] = [];
    api.sendMediaGroup.mockImplementation(async () => { events.push("original album"); return []; });
    api.sendMessage.mockImplementation(async () => { events.push("message"); return { message_id: 100 }; });

    await runBookFlow(api, bookId);

    expect(events.slice(0, 2)).toEqual(["original album", "message"]);
    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completed");
  });

  it("does not offer translation when original final album delivery fails", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    await fs.writeFile(path.join(bookDir, "audio", "ch1-full.ogg"), validTestOgg);
    saveSingleChapterBook({
      postVoicingTranslationEnabled: true,
      nextChapterIndex: 2,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }, { index: 1, title: "Chapter 2", charCount: 18, status: "done" }],
    });
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new Error("Telegram unavailable"));

    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(api.sendMessage.mock.calls.some(([, text]) => String(text).includes("Translate remaining"))).toBe(false);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
  });

  it("retains chapter source files after translated narration so post-voicing translation remains available", async () => {
    saveSingleChapterBook({ translationEnabled: true });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Original chapter text", "utf8");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    generateText.mockResolvedValue({ text: "Русский текст главы" });
    await runBookFlow(makeApi(), bookId);

    await expect(fs.readFile(path.join(bookDir, "chapters", "chapter-0.txt"), "utf8")).resolves.toBe("Original chapter text");
  });

  it("sends the artifact explanations as a separate group after the final album and before completion", async () => {
    saveSingleChapterBook({ format: "pdf" });
    await fs.writeFile(
      path.join(bookDir, "artifacts.json"),
      JSON.stringify([{ id: "f2-1", chapterIndex: 0, chapterTitle: "Chapter 1", page: 2, kind: "chart", caption: "Chart 1", text: "1 2", nearbyText: "", status: "pending" }]),
    );
    const api = makeApi();

    await runBookFlow(api, bookId);

    const captions = audioCaptions(api);
    const artifactIndex = captions.findIndex((caption) => caption.includes("The chart explained."));
    expect(artifactIndex).toBe(captions.length - 1);
    expect(captions.slice(0, artifactIndex).some((caption) => caption.includes("The chart explained."))).toBe(false);
    expect(getBook(bookId)?.status).toBe("done");
    expect(fsSync.existsSync(path.join(bookDir, "artifacts.json"))).toBe(false);
  });

  it("retains chapter source files after normal original narration so post-voicing translation can read it", async () => {
    saveSingleChapterBook({ translationEnabled: false, postVoicingTranslationEnabled: false });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Original source chapter text", "utf8");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(getBook(bookId)?.status).toBe("done");
    // Source text should be preserved
    await expect(fs.readFile(path.join(bookDir, "chapters", "chapter-0.txt"), "utf8")).resolves.toBe("Original source chapter text");
    // Derived audio should have been cleaned up
    expect(fsSync.existsSync(path.join(bookDir, "audio"))).toBe(false);
  });

  it("persists translationRemainingPromptMessageId when offering remaining translation on completion", async () => {
    saveSingleChapterBook({
      postVoicingTranslationEnabled: true,
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
    });
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);

    const api = makeApi();
    api.sendMessage.mockResolvedValueOnce({ message_id: 999 });

    await runBookFlow(api, bookId);

    const book = getBook(bookId);
    expect(book?.translationRemainingPromptMessageId).toBe(999);
  });

  it("does not send remaining prompt when postVoicingTranslationEnabled is not enabled", async () => {
    saveSingleChapterBook({
      postVoicingTranslationEnabled: false,
      nextChapterIndex: 1,
      menuMessageId: 10,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
    });
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);

    const api = makeApi();
    api.sendMessage.mockResolvedValueOnce({ message_id: 999 });

    await runBookFlow(api, bookId);

    const book = getBook(bookId);
    expect(book?.translationRemainingPromptMessageId).toBeUndefined();
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Flow Book"),
      expect.anything(),
    );
  });

  it("delivers translated album without original audio files in full translation mode without ENOENT", async () => {
    generateText.mockResolvedValue({ text: "Русский перевод главы" });
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Source chapter text", "utf8");
    // NOTE: do NOT create bookDir/audio/ch0-full.ogg! Only translated audio is synthesized!
    saveSingleChapterBook({
      translationEnabled: true,
      translatorModel: { providerID: "translator", modelID: "selected" },
    });

    const api = makeApi();
    const sentAudioCaptions: string[] = [];
    api.sendAudio.mockImplementation(async (_chatId, _file, options) => {
      sentAudioCaptions.push(options?.caption ?? "");
      return { message_id: 100, audio: { file_id: "audio-file-1" } };
    });

    await runBookFlow(api, bookId);

    const book = getBook(bookId);
    expect(book?.status).toBe("done");
    // Original final album must NOT be falsely marked complete
    expect(book?.finalAlbumComplete).toBeFalsy();
    expect(book?.finalAlbumPhase).not.toBe("completed");
    // Translated album should be marked complete independently
    expect(book?.translatedAlbumComplete).toBe(true);
    // Completion message must NOT offer translate_remaining
    const completionCall = api.sendMessage.mock.calls.find(([, text]) => !String(text).includes("failed"));
    expect(completionCall?.[1]).not.toContain("Translate remaining");
    expect(completionCall?.[2]?.reply_markup).toBeUndefined();
    // Translated chapter audio AND translated album audio were sent
    expect(api.sendAudio).toHaveBeenCalledTimes(2);
  });

  it("keeps definite rejected translated delivery ambiguous when clearing its checkpoint fails", async () => {
    const statePath = path.join(bookDir, "book-state.json");
    const audioPath = path.join(bookDir, "audio-ru", "ch0-full.ogg");
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(audioPath, validTestOgg);
    const translated = {
      language: "ru" as const, model: { providerID: "translator", modelID: "selected" }, sourceHash: translationSourceHash("Source chapter text"),
      translatedText: "Translated", state: "complete" as const, completedSubChunks: [0], audioPath,
      synthesisCacheIdentity: translatedChapterCacheIdentity("Source chapter text", "Translated", { providerID: "translator", modelID: "selected" }, "gemini-3.8-flash-tts", "Kore"),
      sentGroups: [],
    };
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 1,
      translatorModel: { providerID: "translator", modelID: "selected" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      translatedChapters: { 0: translated },
    });
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValue(new GrammyError(
      "Call to 'sendAudio' failed! (400: rejected)",
      { ok: false, error_code: 400, description: "rejected" },
      "sendAudio",
      {},
    ));
    const originalRename = fsSync.renameSync.bind(fsSync);
    let clearCheckpointFailed = false;
    const rename = vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) {
        const checkpoint = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { translatedChapters?: Record<string, { state?: string; inFlightGroup?: number }> }>;
        };
        const chapter = checkpoint.books[bookId]?.translatedChapters?.[0];
        if (chapter?.state === "complete" && chapter.inFlightGroup === undefined && !chapter.retryConfirmationRequired && !clearCheckpointFailed) {
          clearCheckpointFailed = true;
          throw new Error("clear checkpoint failed");
        }
      }
      return originalRename(oldPath, newPath);
    });

    await expect(deliverTranslatedChapterAudio(api, getBook(bookId)!, {
      chapterIndex: 0, text: "Source chapter text", signal: new AbortController().signal,
    })).rejects.toThrow();
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    rename.mockRestore();
    expect(clearCheckpointFailed).toBe(true);

    vi.restoreAllMocks();
    resetBookProgressState();
    initBookProgressState(statePath);
    const reloaded = getBook(bookId);
    expect(reloaded?.translatedChapters?.[0]).toMatchObject({
      state: "delivery_ambiguous", inFlightGroup: 0, retryConfirmationRequired: true, sentGroups: [],
    });
    const retryApi = makeApi();
    await expect(deliverTranslatedChapterAudio(retryApi, reloaded!, {
      chapterIndex: 0, text: "Source chapter text", signal: new AbortController().signal,
    })).rejects.toThrow(/requires explicit confirmation/);
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("keeps generic errors with a Telegram-like 4xx code ambiguous after translated delivery", async () => {
    const statePath = path.join(bookDir, "book-state.json");
    const audioPath = path.join(bookDir, "audio-ru", "ch0-full.ogg");
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(audioPath, validTestOgg);
    const translated = {
      language: "ru" as const, model: { providerID: "translator", modelID: "selected" }, sourceHash: translationSourceHash("Source chapter text"),
      translatedText: "Translated", state: "complete" as const, completedSubChunks: [0], audioPath,
      synthesisCacheIdentity: translatedChapterCacheIdentity("Source chapter text", "Translated", { providerID: "translator", modelID: "selected" }, "gemini-3.8-flash-tts", "Kore"),
      sentGroups: [],
    };
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 1,
      translatorModel: { providerID: "translator", modelID: "selected" },
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      translatedChapters: { 0: translated },
    });
    flushBookProgressState(true);
    const api = makeApi();
    api.sendAudio.mockRejectedValueOnce(Object.assign(new Error("custom transport failure"), { error_code: 400 }));

    await expect(deliverTranslatedChapterAudio(api, getBook(bookId)!, {
      chapterIndex: 0, text: "Source chapter text", signal: new AbortController().signal,
    })).rejects.toThrow();
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(getBook(bookId)?.translatedChapters?.[0]).toMatchObject({
      state: "delivery_ambiguous", inFlightGroup: 0, retryConfirmationRequired: true, sentGroups: [],
    });

    resetBookProgressState();
    initBookProgressState(statePath);
    const reloaded = getBook(bookId);
    expect(reloaded?.translatedChapters?.[0]).toMatchObject({
      state: "delivery_ambiguous", inFlightGroup: 0, retryConfirmationRequired: true, sentGroups: [],
    });
  });

  it.each([1, 2, 10, 11])("delivers %i translated chapters in independent Telegram album batches", async (count) => {
    const chapters = Array.from({ length: count }, (_unused, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 18, status: "done" as const,
    }));
    const translatedChapters = Object.fromEntries(chapters.map((chapter) => {
      const audioPath = path.join(bookDir, "audio-ru", `ch${chapter.index}.ogg`);
      return [chapter.index, {
        language: "ru" as const,
        model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash(`Source ${chapter.index}`),
        translatedText: `Translated ${chapter.index}`,
        synthesisCacheIdentity: translatedChapterCacheIdentity(`Source ${chapter.index}`, `Translated ${chapter.index}`, { providerID: "translator", modelID: "selected" }, "gemini-3.8-flash-tts", "Kore"),
        state: "complete" as const,
        completedSubChunks: [0],
        audioPath,
        durationSec: 1,
      }];
    }));
    await fs.mkdir(path.join(bookDir, "audio-ru"), { recursive: true });
    for (const chapter of chapters) await fs.writeFile(translatedChapters[chapter.index].audioPath, validTestOgg);
    saveSingleChapterBook({
      status: "done", nextChapterIndex: count, translationEnabled: true,
      translatorModel: { providerID: "translator", modelID: "selected" },
      chapters, translatedChapters,
    });
    const api = makeApi();

    await deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal);

    const expectedBatches = count === 1 ? [1] : count === 11 ? [9, 2] : [count];
    expect(api.sendAudio).toHaveBeenCalledTimes(expectedBatches.filter((size) => size === 1).length);
    expect(api.sendMediaGroup.mock.calls.map(([,_media]) => _media.length)).toEqual(expectedBatches.filter((size) => size > 1));
    expect(api.sendMediaGroup.mock.calls.every(([chatId]) => chatId === -100)).toBe(true);
    expect(api.sendMediaGroup.mock.calls.flatMap(([, media]) => media)).toHaveLength(count - expectedBatches.filter((size) => size === 1).length);
    expect(api.sendMediaGroup.mock.calls.length + api.sendAudio.mock.calls.length).toBe(expectedBatches.length);
    expect(getBook(bookId)?.translatedAudioSentGroups).toEqual(expectedBatches.map((_batch, index) => index));
  });

  it("resumes translated album delivery from its acknowledged group without resending it", async () => {
    const chapters = Array.from({ length: 11 }, (_unused, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 18, status: "done" as const,
    }));
    const translatedChapters = Object.fromEntries(chapters.map((chapter) => {
      const audioPath = path.join(bookDir, "audio-ru", `resume-${chapter.index}.ogg`);
      return [chapter.index, {
        language: "ru" as const, model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash(`Source ${chapter.index}`), translatedText: `Translated ${chapter.index}`,
        state: "complete" as const, completedSubChunks: [0], audioPath, durationSec: 1,
      }];
    }));
    await fs.mkdir(path.join(bookDir, "audio-ru"), { recursive: true });
    for (const chapter of chapters) await fs.writeFile(translatedChapters[chapter.index].audioPath, validTestOgg);
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 11, chapters, translatedChapters,
      translatedAudioSentGroups: [0], telegramChapterAudioSentGroups: [4],
    });
    const api = makeApi();

    await deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal);

    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(api.sendMediaGroup.mock.calls[0]?.[1]).toHaveLength(2);
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)?.translatedAudioSentGroups).toEqual([0, 1]);
    expect(getBook(bookId)?.telegramChapterAudioSentGroups).toEqual([4]);
  });

  it("requires explicit confirmation when both translated-album completion checkpoints fail after Telegram accepts the album", async () => {
    const statePath = path.join(bookDir, "book-state.json");
    const audioPath = path.join(bookDir, "audio-ru", "completion-checkpoint.ogg");
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(audioPath, validTestOgg);
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 1, translationEnabled: true,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      translatedChapters: { 0: {
        language: "ru", model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash("Source"), translatedText: "Translated",
        synthesisCacheIdentity: translatedChapterCacheIdentity("Source", "Translated", { providerID: "translator", modelID: "selected" }, "gemini-3.8-flash-tts", "Kore"),
        state: "complete", completedSubChunks: [0], audioPath, durationSec: 1,
      } },
    });
    flushBookProgressState(true);
    const api = makeApi();
    const originalRename = fsSync.renameSync.bind(fsSync);
    let failedCompletionWrites = 0;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath && failedCompletionWrites < 2) {
        const snapshot = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { translatedAlbumComplete?: boolean; translatedAlbumPhase?: string; translatedAudioSentGroups?: number[] }>;
        };
        const book = snapshot.books[bookId];
        const completionState = book?.translatedAlbumComplete === true && book.translatedAlbumPhase === "completed";
        if (completionState && book?.translatedAudioSentGroups?.length && failedCompletionWrites < 2) {
          failedCompletionWrites += 1;
          throw new Error("completion checkpoint failed");
        }
      }
      return originalRename(oldPath, newPath);
    });

    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/completion could not be persisted/);
    expect(api.sendAudio).toHaveBeenCalledOnce();
    expect(failedCompletionWrites).toBe(1);
    vi.restoreAllMocks();
    resetBookProgressState();
    initBookProgressState(statePath);
    const reloaded = getBook(bookId);
    expect(reloaded?.translatedAlbumComplete).not.toBe(true);
    expect(reloaded?.translatedAlbumPhase).toBe("translated_album_delivery_ambiguous");
    const retryApi = makeApi();
    await expect(deliverTranslatedBookAlbum(retryApi, reloaded!, new AbortController().signal)).rejects.toThrow(/explicit retry confirmation/);
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
  });

  it("requires confirmation after a translated album request fails ambiguously and resumes only after confirmation", async () => {
    const chapters = Array.from({ length: 2 }, (_unused, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 18, status: "done" as const,
    }));
    const translatedChapters = Object.fromEntries(chapters.map((chapter) => {
      const audioPath = path.join(bookDir, "audio-ru", `ambiguous-${chapter.index}.ogg`);
      return [chapter.index, {
        language: "ru" as const, model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash(`Source ${chapter.index}`), translatedText: `Translated ${chapter.index}`,
        state: "complete" as const, completedSubChunks: [0], audioPath, durationSec: 1,
      }];
    }));
    await fs.mkdir(path.join(bookDir, "audio-ru"), { recursive: true });
    for (const chapter of chapters) await fs.writeFile(translatedChapters[chapter.index].audioPath, validTestOgg);
    saveSingleChapterBook({ status: "done", nextChapterIndex: 2, chapters, translatedChapters });
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new Error("response lost"));

    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/ambiguous/);

    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(getBook(bookId)).toMatchObject({ translatedAudioInFlightGroup: 0, translatedAudioAmbiguousGroups: [0], translatedAudioRetryConfirmationRequired: true });
    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/explicit retry confirmation/);
    expect(api.sendMediaGroup).toHaveBeenCalledOnce();

    const book = getBook(bookId);
    if (!book) throw new Error("Book fixture missing");
    book.translatedAudioRetryConfirmationRequired = false;
    await deliverTranslatedBookAlbum(api, book, new AbortController().signal);
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)?.translatedAudioSentGroups).toEqual([0]);
  });

  it("requires explicit confirmation before retrying an ambiguous translated group", async () => {
    const audioPath = path.join(bookDir, "audio-ru", "ambiguous.ogg");
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(audioPath, validTestOgg);
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      translatedChapters: { 0: {
        language: "ru", model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash("Source 0"), translatedText: "Translated 0", state: "complete",
        completedSubChunks: [0], audioPath, durationSec: 1,
      } },
      translatedAudioInFlightGroup: 0,
    });
    const api = makeApi();

    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/explicit retry confirmation/);

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)).toMatchObject({ translatedAudioInFlightGroup: 0, translatedAudioRetryConfirmationRequired: true, translatedAudioAmbiguousGroups: [0] });
  });

  it("persists the translated album safety group before sending and only clears it after completion flush", async () => {
    const audioPath = path.join(bookDir, "audio-ru", "safety.ogg");
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(audioPath, validTestOgg);
    saveSingleChapterBook({
      status: "done", nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      translatedChapters: { 0: {
        language: "ru", model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash("Source 0"), translatedText: "Translated 0", state: "complete",
        completedSubChunks: [0], audioPath, durationSec: 1,
      } },
      translatedAudioSafetyGroups: [0],
      translatedAudioInFlightGroup: 0,
      translatedAudioAmbiguousGroups: [0],
      translatedAudioRetryConfirmationRequired: true,
    });
    const book = getBook(bookId);
    if (!book) throw new Error("Book fixture missing");
    const api = makeApi();

    await expect(deliverTranslatedBookAlbum(api, book, new AbortController().signal)).rejects.toThrow(/explicit retry confirmation/);
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();

    book.translatedAudioRetryConfirmationRequired = false;
    await deliverTranslatedBookAlbum(api, book, new AbortController().signal);

    expect(getBook(bookId)?.translatedAudioSafetyGroups).toEqual([]);
    expect(getBook(bookId)?.translatedAlbumComplete).toBe(true);
  });

  it("persists successful earlier groups when a later translated album group fails ambiguously and retries only that group", async () => {
    const chapters = Array.from({ length: 11 }, (_unused, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 18, status: "done" as const,
    }));
    const translatedChapters = Object.fromEntries(chapters.map((chapter) => {
      const audioPath = path.join(bookDir, "audio-ru", `part-ambig-${chapter.index}.ogg`);
      return [chapter.index, {
        language: "ru" as const, model: { providerID: "translator", modelID: "selected" },
        sourceHash: translationSourceHash(`Source ${chapter.index}`), translatedText: `Translated ${chapter.index}`,
        state: "complete" as const, completedSubChunks: [0], audioPath, durationSec: 1,
      }];
    }));
    await fs.mkdir(path.join(bookDir, "audio-ru"), { recursive: true });
    for (const chapter of chapters) await fs.writeFile(translatedChapters[chapter.index].audioPath, validTestOgg);
    saveSingleChapterBook({ status: "done", nextChapterIndex: 11, chapters, translatedChapters });
    const api = makeApi();
    api.sendMediaGroup
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("batch 1 network dropped"));

    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/ambiguous/);

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)).toMatchObject({
      translatedAudioSentGroups: [0],
      translatedAudioInFlightGroup: 1,
      translatedAudioAmbiguousGroups: [1],
      translatedAudioRetryConfirmationRequired: true,
    });

    await expect(deliverTranslatedBookAlbum(api, getBook(bookId)!, new AbortController().signal)).rejects.toThrow(/explicit retry confirmation/);
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);

    const book = getBook(bookId);
    if (!book) throw new Error("Book fixture missing");
    book.translatedAudioRetryConfirmationRequired = false;
    api.sendMediaGroup.mockResolvedValueOnce([]);

    await deliverTranslatedBookAlbum(api, book, new AbortController().signal);

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(3);
    expect(api.sendMediaGroup.mock.calls[2]?.[1]).toHaveLength(2);
    expect(getBook(bookId)?.translatedAudioSentGroups).toEqual([0, 1]);
    expect(getBook(bookId)?.translatedAudioInFlightGroup).toBeUndefined();
    expect(getBook(bookId)?.translatedAudioAmbiguousGroups).toBeUndefined();
  });

  it("does not resend an already delivered singleton album on retry", async () => {
    saveSingleChapterBook({
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      finalAlbumSentGroups: [0],
    });
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("All chapters"), expect.anything());
  });

  it("persists successful groups and does not auto-resend the unknown failed final album group", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    const bookOgg = validTestOgg;
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`),
      bookOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(statePath);
    flushBookProgressState();

    const firstApi = makeApi();
    firstApi.sendMediaGroup
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("album group unavailable"));
    await runBookFlow(firstApi, bookId);

    expect(firstApi.sendMediaGroup).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)?.finalAlbumSentGroups).toEqual([0]);
    const persisted = JSON.parse(await fs.readFile(statePath, "utf8")) as {
      books: Record<string, { finalAlbumSentGroups?: number[]; finalAlbumPhase?: string }>;
    };
    expect(persisted.books[bookId]?.finalAlbumSentGroups).toEqual([0]);
    expect(persisted.books[bookId]?.finalAlbumPhase).toBe("album_needs_operator_check");

    resetBookProgressState();
    initBookProgressState(statePath);
    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);

    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(synthesizeSubChunk).not.toHaveBeenCalled();
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumSentGroups).toEqual([0]);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
  }, 15_000);

  it("classifies a Telegram 400 rejection of a final album group as rejected and retry-able for that group", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 30, status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    flushBookProgressState(true);

    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new GrammyError(
      "Call to 'sendMediaGroup' failed! (400: rejected)",
      { ok: false, error_code: 400, description: "rejected" },
      "sendMediaGroup",
      {},
    ));
    await runBookFlow(api, bookId);

    expect(getBook(bookId)).toMatchObject({ finalAlbumPhase: "album_group_rejected", finalAlbumRejectedGroup: 0 });
    expect(getBook(bookId)?.finalAlbumSentGroups ?? []).toEqual([]);
  });

  it("classifies a network failure of a final album group as needs_operator_check with the group index", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 30, status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    flushBookProgressState(true);

    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new HttpError("Network request for 'sendMediaGroup' failed!", new Error("socket hang up")));
    await runBookFlow(api, bookId);

    expect(getBook(bookId)).toMatchObject({ finalAlbumPhase: "album_needs_operator_check", finalAlbumUnknownGroup: 0 });
  });

  it("does not call the API when the sending fence cannot be persisted and marks the group not sent", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 30, status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    const statePath = path.join(bookDir, "book-state.json");
    initBookProgressState(statePath);
    flushBookProgressState(true);

    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) throw new Error("disk full");
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_not_sent");
    vi.restoreAllMocks();
  });

  it("durably returns a failed explicit album retry to manual-only recovery", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`),
      validTestOgg,
    )));
    saveSingleChapterBook({
      chapters,
      nextChapterIndex: chapters.length,
      status: "running",
      awaitingContinue: true,
      finalAlbumPhase: "manual_album_retry_requested",
    });
    initBookProgressState(statePath);
    flushBookProgressState(true);
    const failedApi = makeApi();
    failedApi.sendMediaGroup.mockImplementation(async () => {
      throw new Error("Telegram timeout");
    });
    await runBookFlow(failedApi, bookId);

    expect(failedApi.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(failedApi.sendMessage.mock.calls.at(-1)?.[2]).not.toHaveProperty("reply_markup");
    const persistedAfterFailure = JSON.parse(await fs.readFile(statePath, "utf8")) as {
      books: Record<string, { status: string; finalAlbumPhase?: string }>;
    };
    expect(persistedAfterFailure.books[bookId]?.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(persistedAfterFailure.books[bookId]?.status).toBe("paused");

    resetBookProgressState();
    initBookProgressState(statePath);
    const restartApi = makeApi();
    expect(await resumeRunningBooks(restartApi)).toBe(0);
    expect(restartApi.sendMessage).not.toHaveBeenCalled();
    await runBookFlow(restartApi, bookId);

    expect(restartApi.sendMediaGroup).not.toHaveBeenCalled();
  }, 15_000);

  it("requires manual recovery for an interrupted album and does not synthesize an unfinished chapter", async () => {
    saveSingleChapterBook({
      nextChapterIndex: 0,
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "done" },
        { index: 1, title: "Chapter 2", charCount: 18, status: "pending" },
      ],
      finalAlbumPhase: "publishing_final_album",
    });
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    await fs.writeFile(path.join(bookDir, "audio", "ch1-full.ogg"), validTestOgg);

    const api = makeApi();
    expect(await resumeRunningBooks(api)).toBe(0);

    expect(synthesizeSubChunk).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)).toMatchObject({
      status: "paused",
      awaitingContinue: true,
      autoContinue: false,
      finalAlbumPhase: "album_needs_operator_check",
    });
    expect(getBook(bookId)?.finalAlbumComplete).not.toBe(true);
  });

  it("requires explicit user confirmation after restart before resuming a persisted final album", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`),
      validTestOgg,
    )));
    saveSingleChapterBook({
      chapters,
      nextChapterIndex: chapters.length,
      status: "running",
      finalAlbumPhase: "publishing_final_album",
    });
    initBookProgressState(statePath);
    flushBookProgressState(true);

    resetBookProgressState();
    initBookProgressState(statePath);
    const startupApi = makeApi();
    expect(await resumeRunningBooks(startupApi)).toBe(0);
    expect(startupApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(startupApi.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.any(String),
      expect.not.objectContaining({ reply_markup: expect.anything() }),
    );
    await runBookFlow(startupApi, bookId);
    expect(startupApi.sendMediaGroup).not.toHaveBeenCalled();
  }, 15_000);

  it("stops before publishing when the initial album phase checkpoint cannot be written", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    const checkpoint = vi.spyOn(fsSync, "writeFileSync");
    checkpoint.mockImplementation(() => { throw new Error("disk full"); });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    checkpoint.mockRestore();
  });

  it("does not send the next album group when its acknowledged group checkpoint fails", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    const bookOgg = validTestOgg;
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), bookOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    let failNextCheckpoint = true;
    let acceptedGroupCheckpointFailed = false;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumSentGroups?: number[] }>;
        };
        if (failNextCheckpoint && persisted.books[bookId]?.finalAlbumSentGroups?.includes(0)) {
          failNextCheckpoint = false;
          acceptedGroupCheckpointFailed = true;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });
    const checkpoint = vi.spyOn(fsSync, "writeFileSync");

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMessage).not.toHaveBeenCalledWith(-100, expect.stringContaining("All chapters of"), expect.anything());
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("Telegram may have accepted an audiobook album group"), expect.anything());
    expect(acceptedGroupCheckpointFailed).toBe(true);
    expect(getBook(bookId)?.finalAlbumSentGroups).toEqual([]);
    expect(getBook(bookId)?.finalAlbumUnknownGroup).toBe(0);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(getBook(bookId)?.status).not.toBe("done");
    await expect(fs.readFile(path.join(bookDir, "audio", "ch0-full.ogg"))).resolves.toEqual(bookOgg);
    vi.restoreAllMocks();
    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);
    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)?.status).toBe("paused");
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    checkpoint.mockRestore();
    vi.restoreAllMocks();
  }, 15_000);

  it("recovers an accepted album group after both post-send checkpoints fail and requires an explicit duplicate-risk retry", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 30, status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    flushBookProgressState(true);
    const renameSync = fsSync.renameSync;
    let failedAcknowledgedWrites = 0;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) {
        const state = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumSentGroups?: number[]; finalAlbumPhase?: string }>;
        };
        if (state.books[bookId]?.finalAlbumSentGroups?.includes(0) && failedAcknowledgedWrites < 3) {
          failedAcknowledgedWrites += 1;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(failedAcknowledgedWrites).toBe(1);
    expect(getBook(bookId)).toMatchObject({ status: "paused", finalAlbumPhase: "album_needs_operator_check", finalAlbumUnknownGroup: 0 });
    expect(getBook(bookId)?.finalAlbumComplete).not.toBe(true);
    vi.restoreAllMocks();

    resetBookProgressState();
    initBookProgressState(statePath);
    const recovered = getBook(bookId);
    expect(recovered?.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(recovered?.finalAlbumComplete).not.toBe(true);
    const renameAfterRestart = fsSync.renameSync;
    let startupCheckpointFailed = false;
    const startupApi = makeApi();
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (!startupCheckpointFailed && String(oldPath).endsWith(".tmp") && String(newPath) === statePath) {
        startupCheckpointFailed = true;
        throw new Error("disk full");
      }
      return renameAfterRestart(oldPath, newPath);
    });
    await resumeRunningBooks(startupApi);
    expect(getBook(bookId)).toMatchObject({ status: "paused", finalAlbumPhase: "album_needs_operator_check" });
    expect(startupApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(startupApi.sendMessage).not.toHaveBeenCalled();
    expect(startupCheckpointFailed).toBe(false);
    vi.restoreAllMocks();

    resetBookProgressState();
    initBookProgressState(statePath);
    const warningApi = makeApi();
    await resumeRunningBooks(warningApi);
    expect(getBook(bookId)).toMatchObject({ status: "paused", finalAlbumPhase: "album_needs_operator_check" });
    expect(warningApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(warningApi.sendMessage).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  }, 15_000);

  it("offers no Retry when the safety flush persists the ambiguous acknowledged group", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(statePath);
    flushBookProgressState(true);

    const renameSync = fsSync.renameSync;
    let failedAcknowledgedCheckpoint = false;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (!failedAcknowledgedCheckpoint && String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumSentGroups?: number[]; finalAlbumPhase?: string }>;
        };
        const savedBook = persisted.books[bookId];
        if (savedBook?.finalAlbumSentGroups?.includes(0) && savedBook.finalAlbumPhase === "publishing_final_album") {
          failedAcknowledgedCheckpoint = true;
          throw new Error("first checkpoint unavailable");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(failedAcknowledgedCheckpoint).toBe(true);
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(getBook(bookId)).toMatchObject({ finalAlbumPhase: "album_needs_operator_check", finalAlbumSentGroups: [], finalAlbumUnknownGroup: 0 });
    const state = api.sendMessage.mock.calls.at(-1)?.[2];
    expect(state).not.toHaveProperty("reply_markup");

    const persisted = JSON.parse(await fs.readFile(statePath, "utf8")) as {
      books: Record<string, { finalAlbumPhase?: string; finalAlbumSentGroups?: number[] }>;
    };
    expect(persisted.books[bookId]).toMatchObject({ finalAlbumPhase: "album_needs_operator_check", finalAlbumSentGroups: [] });
    vi.restoreAllMocks();
  }, 15_000);

  it("flushes ambiguous state before Retry after a non-Telegram failure past the album fence", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    const audioPath = path.join(bookDir, "audio", "ch0-full.ogg");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(statePath);
    flushBookProgressState(true);

    const renameSync = fsSync.renameSync;
    let fenceWasPersisted = false;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string; finalAlbumSentGroups?: number[]; finalAlbumSendingGroup?: number; status?: string }>;
        };
        const savedBook = persisted.books[bookId];
        if (savedBook?.finalAlbumPhase === "publishing_final_album" && savedBook.finalAlbumSendingGroup === 0) {
          const result = renameSync(oldPath, newPath);
          if (!fenceWasPersisted) {
            fenceWasPersisted = true;
            const book = getBook(bookId);
            if (book) {
              book.finalAlbumPhase = "publishing_final_album";
              book.status = "running";
              book.awaitingContinue = false;
              book.autoContinue = true;
            }
            const staleState = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as {
              books: Record<string, { status?: string; awaitingContinue?: boolean; autoContinue?: boolean; finalAlbumPhase?: string }>;
            };
            staleState.books[bookId] = {
              ...staleState.books[bookId],
              status: "running",
              awaitingContinue: false,
              autoContinue: true,
              finalAlbumPhase: "publishing_final_album",
            };
            fsSync.writeFileSync(statePath, JSON.stringify(staleState));
            fsSync.unlinkSync(audioPath);
          }
          return result;
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(fenceWasPersisted).toBe(true);
    const persisted = JSON.parse(await fs.readFile(statePath, "utf8")) as {
      books: Record<string, { status?: string; awaitingContinue?: boolean; autoContinue?: boolean; finalAlbumPhase?: string }>;
    };
    expect(persisted.books[bookId]).toMatchObject({
      status: "paused", awaitingContinue: true, autoContinue: false, finalAlbumPhase: "album_needs_operator_check",
    });
    expect(api.sendMessage.mock.calls.at(-1)?.[2]).not.toHaveProperty("reply_markup");
    vi.restoreAllMocks();
  }, 15_000);

  it("hides Retry when persisting post-fence failure state fails and restart does not resend", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    const audioPath = path.join(bookDir, "audio", "ch0-full.ogg");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(statePath);
    flushBookProgressState(true);

    const renameSync = fsSync.renameSync;
    let fenceWasPersisted = false;
    let recoveryWriteFailed = false;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath) === statePath) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string; finalAlbumSentGroups?: number[]; finalAlbumSendingGroup?: number; status?: string }>;
        };
        const savedBook = persisted.books[bookId];
        const isFenceWrite = savedBook?.finalAlbumPhase === "publishing_final_album" && savedBook.finalAlbumSendingGroup === 0;
        if (isFenceWrite || (savedBook?.finalAlbumPhase === "album_needs_operator_check" && !savedBook.finalAlbumSentGroups?.length)) {
          if (fenceWasPersisted && !recoveryWriteFailed && savedBook?.status === "paused") {
            recoveryWriteFailed = true;
            throw new Error("post-fence recovery write failed");
          }
          const result = renameSync(oldPath, newPath);
          if (!fenceWasPersisted) fenceWasPersisted = true;
          const book = getBook(bookId);
          if (book) {
            book.finalAlbumPhase = "publishing_final_album";
            book.status = "running";
            book.awaitingContinue = false;
            book.autoContinue = true;
          }
          const staleState = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as {
            books: Record<string, { status?: string; awaitingContinue?: boolean; autoContinue?: boolean; finalAlbumPhase?: string }>;
          };
          staleState.books[bookId] = {
            ...staleState.books[bookId],
            status: "running",
            awaitingContinue: false,
            autoContinue: true,
            finalAlbumPhase: "publishing_final_album",
          };
          fsSync.writeFileSync(statePath, JSON.stringify(staleState));
          if (fsSync.existsSync(audioPath)) fsSync.unlinkSync(audioPath);
          return result;
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(fenceWasPersisted).toBe(true);
    const markup = api.sendMessage.mock.calls.at(-1)?.[2]?.reply_markup as {
      inline_keyboard?: Array<Array<{ callback_data?: string }>>;
    } | undefined;
    expect(markup?.inline_keyboard?.flat().some((button) => button.callback_data === `book:${bookId}:retry`)).not.toBe(true);
    resetBookProgressState();
    initBookProgressState(statePath);
    const restartApi = makeApi();
    expect(await resumeRunningBooks(restartApi)).toBe(0);
    await runBookFlow(restartApi, bookId);
    expect(restartApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(restartApi.sendAudio).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  }, 15_000);

  it("retains earlier accepted groups when a later group's checkpoint fails", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    let failedSecond = false;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumSentGroups?: number[] }>;
        };
        if (!failedSecond && persisted.books[bookId]?.finalAlbumSentGroups?.includes(1)) {
          failedSecond = true;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)).toMatchObject({ finalAlbumSentGroups: [0], finalAlbumUnknownGroup: 1, finalAlbumPhase: "album_needs_operator_check" });
    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);
    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  }, 15_000);

  it("persists ambiguous album delivery as manual-retry-only despite delayed saves", async () => {
    vi.useFakeTimers();
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(
      path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg,
    )));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(statePath);
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    let checkpointFailure = true;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (checkpointFailure && String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumSentGroups?: number[] }>;
        };
        if (persisted.books[bookId]?.finalAlbumSentGroups?.includes(0)) {
          checkpointFailure = false;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    api.sendMediaGroup.mockImplementationOnce(async () => {
      const book = getBook(bookId);
      if (book) saveBook(book);
      return [];
    });
    await runBookFlow(api, bookId);
    vi.advanceTimersByTime(1_000);

    expect(getBook(bookId)).toMatchObject({ status: "paused", awaitingContinue: true, autoContinue: false, finalAlbumPhase: "album_needs_operator_check" });
    expect(getBook(bookId)).toMatchObject({ finalAlbumSentGroups: [], finalAlbumUnknownGroup: 0 });
    const persisted = JSON.parse(await fs.readFile(statePath, "utf8")) as {
      books: Record<string, { status?: string; awaitingContinue: boolean; autoContinue?: boolean; finalAlbumPhase?: string }>;
    };
    expect(persisted.books[bookId]).toMatchObject({ status: "paused", awaitingContinue: true, autoContinue: false, finalAlbumPhase: "album_needs_operator_check" });

    resetBookProgressState();
    initBookProgressState(statePath);
    const startupApi = makeApi();
    await bookProgress.resumeRunningBooks(startupApi);
    await runBookFlow(startupApi, bookId);
    expect(startupApi.sendMediaGroup).not.toHaveBeenCalled();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }, 15_000);

  it("keeps failed album delivery ambiguous across restart without resending", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index, title: `Chapter ${index + 1}`, charCount: 30, status: "done" as const,
    }));
    const statePath = path.join(bookDir, "book-state.json");
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length, finalAlbumPhase: "album_needs_operator_check", finalAlbumSentGroups: [] });
    initBookProgressState(statePath);
    flushBookProgressState();
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new Error("response lost"));
    await runBookFlow(api, bookId);

    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    resetBookProgressState();
    initBookProgressState(statePath);
    const startupApi = makeApi();
    await bookProgress.resumeRunningBooks(startupApi);
    await runBookFlow(startupApi, bookId);
    expect(startupApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumPhase).toBe("album_needs_operator_check");
    vi.restoreAllMocks();
  }, 15_000);

  it("offers Retry without sending when the sending fence cannot be persisted", async () => {
    const chapters = Array.from({ length: 11 }, (_, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      charCount: 30,
      status: "done" as const,
    }));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await Promise.all(chapters.map((chapter) => fs.writeFile(path.join(bookDir, "audio", `ch${chapter.index}-full.ogg`), validTestOgg)));
    saveSingleChapterBook({ chapters, nextChapterIndex: chapters.length });
    initBookProgressState(path.join(bookDir, "book-state.json"));
    flushBookProgressState();
    const renameSync = fsSync.renameSync;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string }>;
        };
        const fenceWrite = persisted.books[bookId]?.finalAlbumPhase === "publishing_final_album"
          && persisted.books[bookId]?.finalAlbumSendingGroup === 0;
        if (fenceWrite) throw new Error("disk full");
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)).toMatchObject({ status: "paused", finalAlbumPhase: "album_not_sent" });
    expect(api.sendMessage.mock.calls.at(-1)?.[2]).toHaveProperty("reply_markup");
    vi.restoreAllMocks();
  }, 15_000);

  it("handles a failed completion-pending checkpoint without reporting album delivery failure", async () => {
    saveSingleChapterBook({
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
    });
    const statePath = path.join(bookDir, "book-state.json");
    initBookProgressState(statePath);
    flushBookProgressState();
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    const renameSync = fsSync.renameSync;
    let failPendingCheckpoint = true;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (failPendingCheckpoint && String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string }>;
        };
        if (persisted.books[bookId]?.finalAlbumPhase === "completion_notification_pending") {
          failPendingCheckpoint = false;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("completion state could not be saved"), expect.anything());
    expect(api.sendMessage).not.toHaveBeenCalledWith(-100, expect.stringContaining("complete audiobook album could not"), expect.anything());
    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(retryApi.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("All chapters"), expect.anything());
    vi.restoreAllMocks();
  }, 15_000);

  it("does not clean up or resend the album when saving completed state fails", async () => {
    saveSingleChapterBook({
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
    });
    const statePath = path.join(bookDir, "book-state.json");
    initBookProgressState(statePath);
    flushBookProgressState();
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    const cleanup = vi.spyOn(bookProgress, "cleanupBookFiles").mockResolvedValue();
    const renameSync = fsSync.renameSync;
    let failCompletedCheckpoint = true;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (failCompletedCheckpoint && String(oldPath).endsWith(".tmp") && String(newPath).endsWith("book-state.json")) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string }>;
        };
        if (persisted.books[bookId]?.finalAlbumPhase === "completed") {
          failCompletedCheckpoint = false;
          throw new Error("disk full");
        }
      }
      return renameSync(oldPath, newPath);
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
    await expect(fs.readFile(path.join(bookDir, "audio", "ch0-full.ogg"))).resolves.toEqual(validTestOgg);
    expect(api.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("completion notice may repeat"), expect.anything());

    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(retryApi.sendMessage).toHaveBeenCalledWith(-100, expect.stringContaining("All chapters"), expect.anything());
    expect(cleanup).toHaveBeenCalledOnce();
    cleanup.mockRestore();
    vi.restoreAllMocks();
  }, 15_000);

  it("resumes a failed completion notification without resending the album and cleans up after its checkpoint", async () => {
    saveSingleChapterBook({
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      finalAlbumPhase: "completion_notification_pending",
      finalAlbumSentGroups: [0],
    });
    const statePath = path.join(bookDir, "book-state.json");
    initBookProgressState(statePath);
    flushBookProgressState();
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    const cleanup = vi.spyOn(bookProgress, "cleanupBookFiles").mockResolvedValue();

    const firstApi = makeApi();
    firstApi.sendMessage.mockRejectedValueOnce(new Error("notification response lost"));
    await runBookFlow(firstApi, bookId);

    expect(firstApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(firstApi.sendAudio).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completion_notification_pending");

    const events: string[] = [];
    const retryApi = makeApi();
    retryApi.sendMessage.mockImplementation(async () => {
      events.push("notification");
      return { message_id: 300 };
    });
    cleanup.mockImplementation(async () => { events.push("cleanup"); });
    await runBookFlow(retryApi, bookId);

    expect(retryApi.sendMediaGroup).not.toHaveBeenCalled();
    expect(retryApi.sendAudio).not.toHaveBeenCalled();
    expect(events).toEqual(["notification", "cleanup"]);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completed");
    cleanup.mockRestore();
  }, 15_000);

  it("keeps chapter audio files when final album validation fails", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), Buffer.from("OggS-corrupt"));
    saveSingleChapterBook({
      nextChapterIndex: 1,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(getBook(bookId)?.status).toBe("done");
    expect(getBook(bookId)?.finalAlbumComplete).not.toBe(true);
    await expect(fs.readFile(path.join(bookDir, "audio", "ch0-full.ogg"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reuses a valid saved chapter OGG after the chapter send fails", async () => {
    saveSingleChapterBook({ sendIntermediateParts: false });
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);
    const failedApi = makeApi();
    failedApi.sendAudio.mockRejectedValueOnce(new Error("Telegram unavailable"));
    await runBookFlow(failedApi, bookId);
    const synthesisCount = vi.mocked(synthesizeSubChunk).mock.calls.length;

    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);

    expect(vi.mocked(synthesizeSubChunk)).toHaveBeenCalledTimes(synthesisCount);
    expect(retryApi.sendAudio).toHaveBeenCalledTimes(2);
  });

  it("sends the part and the full chapter, then pauses for continue confirmation", async () => {
    saveSingleChapterBook({
      sendIntermediateParts: true,
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "pending" },
        { index: 1, title: "Chapter 2", charCount: 19, status: "pending" },
      ],
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(getBook(bookId)?.telegramChapterAudio).toHaveLength(1);
    expect(getBook(bookId)?.telegramChapterAudio?.[0]?.chapterIndex).toBe(0);
    expect(getBook(bookId)?.telegramChapterAudio?.[0]?.fileId).toBe("file-200");

    expect(synthesizeSubChunk).toHaveBeenCalledTimes(1);
    expect(audioCaptions(api)).toEqual([
      expect.stringContaining("Chapter 1 - part 1/1"),
      expect.stringContaining("Chapter 1 - full chapter"),
    ]);
    expect(api.sendAudio).toHaveBeenCalledWith(
      -100,
      expect.anything(),
      expect.objectContaining({ performer: "Flow Book", message_thread_id: 50 }),
    );

    const updated = getBook(bookId);
    expect(updated?.nextChapterIndex).toBe(1);
    expect(updated?.chapters[0].status).toBe("done");
    expect(updated?.awaitingContinue).toBe(true);
    expect(updated?.chapterProgress).toBeUndefined();
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Chapter 1"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("sends each part once and the full chapter once for a multi-part chapter", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook({ sendIntermediateParts: true });

    const api = makeApi();
    await runBookFlow(api, bookId);

    const captions = audioCaptions(api);
    const partCaptions = captions.filter((c) => c.includes(" - part "));
    const fullCaptions = captions.filter((c) => c.includes(" - full chapter"));
    expect(partCaptions.length).toBeGreaterThanOrEqual(2);
    partCaptions.forEach((caption, index) => {
      expect(caption).toContain(`part ${index + 1}/${partCaptions.length}`);
    });
    expect(fullCaptions).toHaveLength(1);
    expect(synthesizeSubChunk).toHaveBeenCalledTimes(partCaptions.length);
  });

  it("attaches translate button only to full chapter audio and records its message_id in chapterAudioMessageIds", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook({ sendIntermediateParts: true });

    let messageIdCounter = 500;
    const api = makeApi();
    api.sendAudio.mockImplementation(async () => ({
      message_id: messageIdCounter++,
      audio: { file_id: `audio-file-${messageIdCounter}` },
    }));

    await runBookFlow(api, bookId);

    const audioCalls = api.sendAudio.mock.calls;
    const partCalls = audioCalls.filter((c) => String(c[2]?.caption).includes(" - part "));
    const fullCalls = audioCalls.filter((c) => String(c[2]?.caption).includes(" - full chapter"));
    expect(partCalls.length).toBeGreaterThanOrEqual(2);
    expect(fullCalls).toHaveLength(1);
    for (const call of partCalls) {
      expect(call[2]?.reply_markup).toBeUndefined();
    }
    const fullCall = fullCalls[0];
    expect(fullCall[2]?.reply_markup).toBeDefined();
    const inlineKeyboard = (fullCall[2]?.reply_markup as { inline_keyboard: Array<Array<{ callback_data?: string }>> }).inline_keyboard;
    expect(inlineKeyboard[0]?.[0]?.callback_data).toBe(`book:${bookId}:translate_chapter:0`);

    const fullCallResult = await api.sendAudio.mock.results[audioCalls.indexOf(fullCall)]?.value as { message_id: number };
    const book = getBook(bookId);
    expect(book?.chapterAudioMessageIds?.[0]).toBe(fullCallResult.message_id);
  });

  it("persists delivered chapter identity without retry when sendAudio returns only message_id", async () => {
    saveSingleChapterBook();
    const api = makeApi();
    api.sendAudio.mockResolvedValue({ message_id: 777 } as never);

    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalledTimes(2);
    const book = getBook(bookId);
    expect(book?.chapterAudioMessageIds?.[0]).toBe(777);
    expect(book?.telegramChapterAudio).toEqual([{ chapterIndex: 0, messageId: 777 }]);
    expect(book?.telegramChapterAudioState?.[0]).toEqual({ complete: true, messageId: 777 });
    expect(book?.finalAlbumComplete).toBe(true);
    expect(api.sendAudio).toHaveBeenCalledTimes(2);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio.mock.calls[1]?.[1]).toMatchObject({ fileData: expect.any(Buffer) });
  });

  it("publishes the final album from reusable Telegram audio when only some local OGGs remain", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    saveSingleChapterBook({
      nextChapterIndex: 2,
      telegramChapterAudio: [
        { chapterIndex: 0, messageId: 801 },
        { chapterIndex: 1, messageId: 802, fileId: "file-802" },
      ],
      telegramChapterAudioState: {
        0: { complete: true, messageId: 801 },
        1: { complete: true, messageId: 802, fileId: "file-802" },
      },
      chapters: [
        { index: 0, title: "Chapter 1", charCount: 18, status: "done" },
        { index: 1, title: "Chapter 2", charCount: 18, status: "done" },
      ],
    });
    const api = makeApi();

    await runBookFlow(api, bookId);

    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(getBook(bookId)?.finalAlbumComplete).toBe(true);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completed");
  });

  it("resumes remaining delivery groups instead of republishing an album after a sent group", async () => {
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), validTestOgg);
    saveSingleChapterBook({
      nextChapterIndex: 2,
      chapters: Array.from({ length: 11 }, (_, index) => ({ index, title: `Chapter ${index + 1}`, charCount: 18, status: "done" as const })),
      telegramChapterAudio: Array.from({ length: 11 }, (_, index) => ({ chapterIndex: index, messageId: 800 + index, fileId: `file-${index}` })),
      telegramChapterAudioState: Object.fromEntries(Array.from({ length: 11 }, (_, index) => [index, { complete: true, messageId: 800 + index, fileId: `file-${index}` }])),
      telegramChapterAudioSentGroups: [0],
    });
    const api = makeApi();

    await publishBookAlbums(api, getBook(bookId)!, new AbortController());

    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(api.sendMediaGroup.mock.calls[0]?.[1].map((item) => item.media)).toEqual(Array.from({ length: 2 }, (_, index) => `file-${index + 9}`));
  });

  it("keeps an ambiguous delivered-audio merge paused for manual retry without completing or resuming it", async () => {
    const chapters = [
      { index: 0, title: "Chapter 1", charCount: 18, status: "done" as const },
      { index: 1, title: "Chapter 2", charCount: 18, status: "done" as const },
    ];
    const records = chapters.map((chapter) => ({ chapterIndex: chapter.index, messageId: 800 + chapter.index, fileId: `file-${chapter.index}` }));
    saveSingleChapterBook({
      chapters,
      nextChapterIndex: chapters.length,
      telegramChapterAudio: records,
      telegramChapterAudioState: Object.fromEntries(records.map((record) => [record.chapterIndex, { complete: true, messageId: record.messageId, fileId: record.fileId }])),
    });
    const api = makeApi();
    api.sendMediaGroup.mockRejectedValueOnce(new Error("response lost"));

    await runBookFlow(api, bookId);

    expect(getBook(bookId)).toMatchObject({
      status: "paused",
      awaitingContinue: true,
      autoContinue: false,
      finalAlbumPhase: "album_needs_operator_check",
      telegramChapterAudioAmbiguousGroups: [0],
    });
    expect(api.sendMediaGroup).toHaveBeenCalledOnce();
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("recovers a corrupt local OGG from its reusable Telegram file ID", async () => {
    resetBookProgressState();
    initBookProgressState(path.join(bookDir, "book-state.json"));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), Buffer.from("not an OGG"));
    saveSingleChapterBook({
      nextChapterIndex: 1,
      finalAlbumPhase: "manual_album_retry_requested",
      finalAlbumComplete: false,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 801, fileId: "file-801" }],
      telegramChapterAudioState: { 0: { complete: true, messageId: 801, fileId: "file-801" } },
    });
    const api = makeApi();

    await publishBookAlbums(api, getBook(bookId)!, new AbortController());

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio).toHaveBeenCalledOnce();
    expect(api.sendAudio.mock.calls[0]?.[1]).toBe("file-801");
    expect(getBook(bookId)?.finalAlbumComplete).toBe(true);
  });

  it("does not mark a corrupt local OGG complete when no reusable file ID exists", async () => {
    resetBookProgressState();
    initBookProgressState(path.join(bookDir, "book-state.json"));
    await fs.mkdir(path.join(bookDir, "audio"), { recursive: true });
    await fs.writeFile(path.join(bookDir, "audio", "ch0-full.ogg"), Buffer.from("not an OGG"));
    saveSingleChapterBook({
      nextChapterIndex: 1,
      finalAlbumPhase: "manual_album_retry_requested",
      finalAlbumComplete: false,
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 801 }],
      telegramChapterAudioState: { 0: { complete: true, messageId: 801 } },
    });
    const api = makeApi();

    await publishBookAlbums(api, getBook(bookId)!, new AbortController());

    expect(api.sendMediaGroup).not.toHaveBeenCalled();
    expect(api.sendAudio).not.toHaveBeenCalled();
    expect(getBook(bookId)?.finalAlbumComplete).not.toBe(true);
    expect(getBook(bookId)?.finalAlbumPhase).not.toBe("completed");
    expect(api.sendMessage.mock.calls.at(-1)?.[2]).toHaveProperty("reply_markup");
  });

  it("does not resume a completed album while an ambiguous Telegram group remains", async () => {
    resetBookProgressState();
    initBookProgressState(path.join(bookDir, "book-state.json"));
    const validOggPath = path.join(bookDir, "audio", "ch0-full.ogg");
    await fs.mkdir(path.dirname(validOggPath), { recursive: true });
    await fs.writeFile(validOggPath, validTestOgg);
    saveSingleChapterBook({
      nextChapterIndex: 1,
      finalAlbumComplete: true,
      finalAlbumPhase: "completion_notification_pending",
      chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "done" }],
      telegramChapterAudio: [{ chapterIndex: 0, messageId: 801, fileId: "file-801" }],
      telegramChapterAudioState: { 0: { complete: true, messageId: 801, fileId: "file-801" } },
      telegramChapterAudioAmbiguousGroups: [0],
    });
    const api = makeApi();

    await publishBookAlbums(api, getBook(bookId)!, new AbortController());

    expect(getBook(bookId)?.finalAlbumComplete).toBe(true);
    expect(getBook(bookId)?.finalAlbumPhase).toBe("completed");
    expect(getBook(bookId)?.telegramChapterAudioAmbiguousGroups).toEqual([0]);
    expect(api.sendAudio).not.toHaveBeenCalled();
  });

  it("skips intermediate parts and sends only full chapter audio when sendIntermediateParts is omitted or false", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook(); // sendIntermediateParts is undefined (default false)

    const api = makeApi();
    await runBookFlow(api, bookId);

    const captions = audioCaptions(api);
    expect(captions.some((c) => c.includes(" - part "))).toBe(false);
    expect(captions.filter((c) => c.includes(" - full chapter"))).toHaveLength(1);
    expect(synthesizeSubChunk).toHaveBeenCalledTimes(2);
  });

  it("reuses persisted sub-chunk WAVs and skips parts already sent on resume", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook({ sendIntermediateParts: true });

    // First run: the first part succeeds, the second fails after it was persisted.
    vi.mocked(synthesizeSubChunk).mockImplementation(async (chunk) => {
      if (chunk.startsWith("B")) throw new BookSynthesisError("network down");
      return okSubChunk(chunk);
    });
    const firstApi = makeApi();
    await runBookFlow(firstApi, bookId);
    const sentInFirstRun = firstApi.sendAudio.mock.calls.length;
    expect(sentInFirstRun).toBe(1);

    const audioDir = path.join(bookDir, "audio");
    const persisted = await fs.readdir(audioDir);
    expect(persisted).toContain("ch0-sub0.wav");

    // Resume: only the failed part is synthesized and sent; the full file goes out once.
    vi.mocked(synthesizeSubChunk).mockReset();
    vi.mocked(synthesizeSubChunk).mockImplementation(async (chunk) => okSubChunk(chunk));
    const secondApi = makeApi();
    const book = getBook(bookId);
    if (book) {
      book.chapters[0].status = "pending";
      book.status = "running";
      saveBook(book);
    }
    await runBookFlow(secondApi, bookId);

    expect(synthesizeSubChunk).toHaveBeenCalledTimes(1);
    expect(vi.mocked(synthesizeSubChunk).mock.calls[0][0]).toMatch(/^B/);
    const resumedCaptions = audioCaptions(secondApi);
    expect(resumedCaptions.filter((c) => c.includes(" - part 2/2")).length).toBe(1);
    expect(resumedCaptions.filter((c) => c.includes(" - full chapter")).length).toBe(1);
    expect(resumedCaptions.some((c) => c.includes(" - part 1/2"))).toBe(false);
    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });

  it("does not mark a chapter done when its audio is far shorter than its text", async () => {
    const text = "A".repeat(3000);
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook();

    vi.mocked(synthesizeSubChunk).mockResolvedValue({
      wav: pcmToWav(Buffer.alloc(24000 * 2, 0), 24000),
      durationSec: 1,
      retries: 0,
      fallbackUsed: false,
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.chapters[0].status).toBe("failed");
    expect(updated?.status).toBe("paused");
    expect(audioCaptions(api).some((c) => c.includes("full chapter"))).toBe(false);
  });

  it("prevents concurrent duplicate runs (idempotent)", async () => {
    saveSingleChapterBook({
      title: "Idempotent Book",
      chapters: [{ index: 0, title: "Ch 1", charCount: 10, status: "pending" }],
    });

    const api = makeApi();
    vi.mocked(synthesizeSubChunk).mockImplementation(async (chunk) => {
      expect(isBookFlowRunning(bookId)).toBe(true);
      return okSubChunk(chunk);
    });

    const promise1 = runBookFlow(api, bookId);
    const promise2 = runBookFlow(api, bookId); // Should be ignored
    await Promise.all([promise1, promise2]);

    expect(synthesizeSubChunk).toHaveBeenCalledTimes(1);
  });

  it("includes a keys action when a chapter synthesis fails", async () => {
    saveSingleChapterBook({
      title: "Failing Book",
      chapters: [{ index: 0, title: "Failed Chapter", charCount: 10, status: "pending" }],
    });

    vi.mocked(synthesizeSubChunk).mockRejectedValueOnce(new BookSynthesisError("Gemini quota exceeded"));

    const api = makeApi();
    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.status).toBe("paused");
    expect(updated?.chapters[0].status).toBe("failed");
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Gemini quota exceeded"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    const failureMessage = api.sendMessage.mock.calls.find((call) =>
      String(call[1]).includes("Gemini quota exceeded"),
    );
    const keyboard = failureMessage?.[2].reply_markup.inline_keyboard;
    expect(keyboard?.flat().map((button) => button.callback_data)).toContain(
      `book:${bookId}:keys`,
    );
  });

  it("shows the quota hint instead of the raw message for RATE_LIMIT", async () => {
    saveSingleChapterBook({
      title: "Limited Book",
      chapters: [{ index: 0, title: "Limited Chapter", charCount: 10, status: "pending" }],
    });

    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), "Short chapter text", "utf8");

    vi.mocked(synthesizeSubChunk).mockRejectedValueOnce(
      new ValidatedBookSynthesisError("TTS provider rate limit exhausted", "RATE_LIMIT"),
    );

    const api = makeApi();
    await runBookFlow(api, bookId);

    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Request limit reached"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
    // The failure carries its code and a sanitized detail line; no stack trace.
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Error: RATE_LIMIT\nDetails: TTS provider rate limit exhausted"),
      expect.anything(),
    );
  });

  it("shows the TELEGRAM_SEND code and the grammy description in the failed chapter message", async () => {
    saveSingleChapterBook({
      chapters: [{ index: 0, title: "Send Fail", charCount: 18, status: "pending" }],
    });
    const api = makeApi();
    const grammyError = Object.assign(new Error("Call to 'sendAudio' failed"), {
      error_code: 400,
      description: "Bad Request: wrong file identifier",
    });
    api.sendAudio.mockRejectedValue(grammyError);

    await runBookFlow(api, bookId);

    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Error: TELEGRAM_SEND (HTTP 400)\nDetails: Bad Request: wrong file identifier"),
      expect.anything(),
    );
    const failedText = api.sendMessage.mock.calls.map((c) => String(c[1])).join("\n");
    expect(failedText).not.toContain("\n    at ");
  });

  it("preserves chapter delivery but rejects non-contiguous indices for the final album", async () => {
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-5.txt"), "Renumbered text", "utf8");

    saveSingleChapterBook({
      title: "Renumbered Book",
      format: "epub",
      chapters: [{ index: 5, title: "Chapter Five", charCount: 15, status: "pending" }],
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.nextChapterIndex).toBe(1);
    expect(updated?.chapters[0].status).toBe("done");
    expect(synthesizeSubChunk).toHaveBeenCalledWith("Renumbered text", expect.anything());
    expect(api.sendAudio).toHaveBeenCalledTimes(1);
    expect(api.sendMediaGroup).not.toHaveBeenCalled();
  });

  it("resets running chapter and sets awaitingContinue=true on user Stop", async () => {
    saveSingleChapterBook({
      title: "Abort Book",
      format: "epub",
      chapters: [{ index: 0, title: "Ch 1", charCount: 10, status: "pending" }],
      autoContinue: true,
    });

    const api = makeApi();
    vi.mocked(synthesizeSubChunk).mockImplementation(async () => {
      // Trigger abort while running
      abortBookFlow(bookId);
      const err = new Error("AbortError");
      err.name = "AbortError";
      throw err;
    });

    await runBookFlow(api, bookId);

    const updated = getBook(bookId);
    expect(updated?.status).toBe("paused");
    expect(updated?.chapters[0].status).toBe("pending"); // Reset to pending
    expect(updated?.awaitingContinue).toBe(true);
    expect(updated?.autoContinue).toBe(false); // Reset to false
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Audiobook synthesis stopped"),
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            expect.arrayContaining([
              expect.objectContaining({ callback_data: `book:${bookId}:next` }),
            ]),
          ]),
        }),
      }),
    );
  });

  it("truncates caption to <=1024 code points and titles to <=64 chars", async () => {
    const longTitle = "T".repeat(1100);
    const longBookTitle = "B".repeat(2000);

    saveSingleChapterBook({
      title: longBookTitle,
      format: "txt",
      chapters: [{ index: 0, title: longTitle, charCount: 10, status: "pending" }],
    });

    const api = makeApi();
    await runBookFlow(api, bookId);

    const callArgs = api.sendAudio.mock.calls[0][2];
    expect(Array.from(callArgs.caption).length).toBeLessThanOrEqual(1024);
    // Chapter titles are capped at parse time (normalizeTitle), so the caption stays under the limit without an ellipsis.
    expect(Array.from(callArgs.title).length).toBeLessThanOrEqual(64);
    expect(Array.from(callArgs.performer).length).toBeLessThanOrEqual(64);
  });

  it("fails the chapter when a part cannot be sent, then retry sends only the missing parts", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook({ sendIntermediateParts: true });

    const failingApi = makeApi();
    failingApi.sendAudio
      .mockResolvedValueOnce({ message_id: 201 })
      .mockRejectedValueOnce(new Error("telegram unreachable"));
    await runBookFlow(failingApi, bookId);

    const failed = getBook(bookId);
    expect(failed?.chapters[0].status).toBe("failed");
    expect(failed?.status).toBe("paused");
    expect(failed?.chapterProgress).toMatchObject({ sentParts: 1, fullSent: false });
    expect(failingApi.sendMessage).toHaveBeenCalledWith(
      -100,
      expect.stringContaining("Could not send"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);

    expect(audioCaptions(retryApi).slice(0, 2)).toEqual([
      expect.stringContaining("Chapter 1 - part 2/2"),
      expect.stringContaining("Chapter 1 - full chapter"),
    ]);
    // Both WAVs were persisted before the failed send, so the retry reuses them.
    expect(synthesizeSubChunk).toHaveBeenCalledTimes(2);
    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });

  it("keeps delivered parts recorded when the chapter length check fails, so retry does not resend them", async () => {
    const text = `${"A".repeat(4000)}\n\n${"B".repeat(4000)}`;
    await fs.writeFile(path.join(bookDir, "chapters", "chapter-0.txt"), text, "utf8");
    saveSingleChapterBook({ sendIntermediateParts: true });

    // Each part is 1 s long, far shorter than its text: the whole-chapter check fails after the parts were sent.
    vi.mocked(synthesizeSubChunk).mockResolvedValue({
      wav: pcmToWav(Buffer.alloc(24000 * 2, 0), 24000),
      durationSec: 1,
      retries: 0,
      fallbackUsed: false,
    });
    const firstApi = makeApi();
    await runBookFlow(firstApi, bookId);

    expect(getBook(bookId)?.chapters[0].status).toBe("failed");
    expect(getBook(bookId)?.chapterProgress).toMatchObject({ sentParts: 2, fullSent: false });
    expect(audioCaptions(firstApi).filter((c) => c.includes(" - part ")).length).toBe(2);

    vi.mocked(synthesizeSubChunk).mockImplementation(async (chunk) => okSubChunk(chunk));
    const retryApi = makeApi();
    await runBookFlow(retryApi, bookId);

    expect(audioCaptions(retryApi).slice(0, 1)).toEqual([expect.stringContaining("Chapter 1 - full chapter")]);
    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });
});
