import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeTitle, titleFromFileName, toAudioFileName } from "../../src/book/text-utils.js";
import { joinTitles } from "../../src/book/parse/structure.js";
import { parseBook } from "../../src/book/parse/index.js";
import {
  getBook,
  getBookDataDir,
  healStoredTitles,
  initBookProgressState,
  resetBookProgressState,
  saveBook,
  type StoredBookState,
} from "../../src/book/progress.js";
import { runBookFlow } from "../../src/book/flow.js";
import { synthesizeSubChunk } from "../../src/book/synthesize.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import { pcmToWav } from "../../src/tts/client.js";
import { spawn } from "node:child_process";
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
  return { synthesizeSubChunk: vi.fn(), BookSynthesisError };
});

vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn() };
});

const NEWLINE_TITLE = "Введение\n\n\n\n\nСложные прогнозы и простые прогнозы";
const validTestOgg = await new Promise<Buffer>((resolve, reject) => {
  const encoder = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0", "-c:a", "libopus", "-f", "ogg", "pipe:1"]);
  const chunks: Buffer[] = [];
  encoder.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  encoder.once("error", reject);
  encoder.once("close", (code) => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg exited: ${code}`)));
  encoder.stdin.end(Buffer.alloc(24000 * 2, 0));
});

function wavForText(text: string) {
  const durationSec = text.length / 15;
  const pcm = Buffer.alloc(Math.round(durationSec * 24000) * 2, 0);
  return { wav: pcmToWav(pcm, 24000), durationSec, retries: 0, fallbackUsed: false };
}

describe("title normalization", () => {
  it("collapses newlines, tabs and Unicode separators into one line", () => {
    expect(normalizeTitle(NEWLINE_TITLE)).toBe("Введение Сложные прогнозы и простые прогнозы");
    expect(normalizeTitle("a\r\nb\tc\u2028d\u00a0e")).toBe("a b c d e");
  });

  it("caps the title by code points", () => {
    const long = "я".repeat(200);
    expect(Array.from(normalizeTitle(long))).toHaveLength(120);
  });

  it("joins nested titles on a single line", () => {
    expect(joinTitles("Part\nI", "Chapter\n\n1")).toBe("Part I. Chapter 1");
  });

  it("derives a fallback title from the file name without its extension", () => {
    expect(titleFromFileName("Моя книга.txt")).toBe("Моя книга");
    expect(titleFromFileName("book.fb2.zip")).toBe("book");
    expect(titleFromFileName(".txt")).toBe("Book");
  });

  it("produces an ASCII-safe audio file name without newlines", () => {
    const name = toAudioFileName(NEWLINE_TITLE + " (1/2)");
    expect(name).toMatch(/^[A-Za-z0-9_]+\.ogg$/);
    expect(name).not.toMatch(/[\r\n]/);
    expect(toAudioFileName("")).toBe("audio.ogg");
  });
});

describe("parseBook title hygiene", () => {
  it("never returns a title or chapter title containing a newline", async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook><description><title-info><book-title>Книга</book-title></title-info></description>
<body><section><title><p>Введение</p><p>Сложные</p></title><p>${"Текст. ".repeat(400)}</p></section></body></FictionBook>`;
    const book = await parseBook(Buffer.from(xml, "utf8"), "book.fb2");
    for (const chapter of book.chapters) {
      expect(chapter.title).not.toMatch(/[\r\n]/);
    }
  });
});

describe("persisted title healing", () => {
  let storageDir: string;

  beforeEach(() => {
    resetBookProgressState();
    storageDir = fs.mkdtempSync(path.join(process.env.OPENCODE_SCRATCH_DIR || os.tmpdir(), "title-heal-"));
  });

  afterEach(() => {
    resetBookProgressState();
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  it("heals old stored chapter and book titles that contain newlines", () => {
    const stored = {
      id: "4c07b41d",
      chatId: -100,
      threadId: 7,
      userId: 1,
      title: "Книга\n\nс переносами",
      format: "fb2",
      sourcePath: "",
      voice: null,
      chapters: [
        { index: 0, title: NEWLINE_TITLE, charCount: 10, status: "pending" },
      ],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "paused",
      updatedAt: Date.now(),
    } as unknown as StoredBookState;
    const healed = healStoredTitles(stored);
    expect(healed.title).toBe("Книга с переносами");
    expect(healed.chapters[0].title).toBe("Введение Сложные прогнозы и простые прогнозы");
  });

  it("applies healing when state is loaded from disk", () => {
    const file = path.join(storageDir, "books.json");
    const stored = {
      books: {
        "4c07b41d": {
          id: "4c07b41d",
          chatId: -100,
          threadId: 7,
          userId: 1,
          title: "Book",
          format: "fb2",
          sourcePath: "",
          voice: null,
          chapters: [{ index: 0, title: NEWLINE_TITLE, charCount: 10, status: "pending" }],
          nextChapterIndex: 0,
          awaitingContinue: false,
          updatedAt: Date.now(),
        },
      },
    };
    fs.writeFileSync(file, JSON.stringify(stored), "utf8");
    initBookProgressState(file);
    expect(getBook("4c07b41d")?.chapters[0].title).not.toMatch(/[\r\n]/);
  });
});

describe("chapter delivery with a newline title", () => {
  const bookId = "title_safety_book";
  useIsolatedScratchDir();
  let bookDir: string;

  beforeEach(async () => {
    resetBookProgressState();
    vi.clearAllMocks();
    bookDir = getBookDataDir(bookId);
    fs.mkdirSync(path.join(bookDir, "chapters"), { recursive: true });
    fs.writeFileSync(path.join(bookDir, "chapters", "chapter-0.txt"), "Short chapter text", "utf8");
    vi.mocked(synthesizeSubChunk).mockImplementation(async (text) => {
      const { wav, durationSec, retries, fallbackUsed } = wavForText(text);
      return { wav, durationSec, retries, fallbackUsed };
    });
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);
  });

  it("sends audio with a safe Unicode chapter filename and single-line metadata", async () => {
    saveBook({
      id: bookId,
      chatId: -100,
      threadId: 50,
      userId: 1,
      title: "Book",
      format: "txt",
      sourcePath: "",
      voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
      sendIntermediateParts: true,
      chapters: [{ index: 0, title: NEWLINE_TITLE, charCount: 18, status: "pending" }],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: Date.now(),
    });

    const api = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
      sendAudio: vi.fn().mockResolvedValue({ message_id: 200 }),
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Parameters<typeof runBookFlow>[0];

    await runBookFlow(api, bookId);

    expect(api.sendAudio).toHaveBeenCalled();
    for (const call of api.sendAudio.mock.calls) {
      const input = call[1] as { filename?: string };
      expect(input.filename).toBeDefined();
      expect(input.filename).not.toMatch(/[\r\n]/);
      expect(input.filename).toMatch(/^01 .+ - Book\.ogg$/);
      expect(call[2].title).not.toMatch(/[\r\n]/);
      expect(call[2].caption).not.toMatch(/[\r\n]/);
    }
    expect(getBook(bookId)?.chapters[0].status).toBe("done");
  });
});
