import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";
import { KeyCooldownStore } from "../../src/book/key-cooldown-store.js";
import { buildKeyChooserKeyboard } from "../../src/book/key-menu.js";
import { runBookFlow } from "../../src/book/flow.js";
import { synthesizeSubChunk } from "../../src/book/synthesize.js";
import { BookGeminiKeyCoolingError, resetKeyGateStateForTests } from "../../src/book/key-gate.js";
import { getBook, getBookDataDir, initBookProgressState, resetBookProgressState, saveBook } from "../../src/book/progress.js";
import { keyIdFor } from "../helpers/key-id.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import type { BookState } from "../../src/book/types.js";
import { pcmToWav } from "../../src/tts/client.js";
import { t } from "../../src/i18n/index.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

// keyStore() is the only shared cooldown store; each test swaps in its own file.
const stores = vi.hoisted(() => ({ current: undefined as KeyCooldownStore | undefined }));
vi.mock("../../src/book/key-gate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/key-gate.js")>();
  return { ...actual, keyStore: () => stores.current };
});

vi.mock("../../src/book/audio-join.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/audio-join.js")>();
  return { ...actual, encodePcmToOgg: vi.fn() };
});

// Real Ogg validation spawns ffmpeg, which CI runners do not provide; tests keep the OggS header check.
vi.mock("../../src/book/chapter-audio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/chapter-audio.js")>();
  return { ...actual, isValidOggAudio: vi.fn(async (ogg: Buffer) => ogg.equals(validTestOgg)) };
});

const fetchMock = vi.fn<typeof fetch>();
const validTestOgg = readFileSync(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));

const PRIMARY = "AIza-fake-e2e-primary-11111111";
const POOL_KEY = "AIza-fake-e2e-pool-22222222";
const NOW = Date.parse("2026-11-05T10:00:00.000Z");
const RETRY_AFTER_SEC = 77394; // 21h29m54s
const RETRY_AFTER_UNTIL = "2026-11-06T07:29:54.000Z";
const RETRY_AFTER_LABEL = "2026-11-06 07:29:54 UTC";
const ESTIMATED_UNTIL = "2026-11-05T11:00:00.000Z";
const ESTIMATED_LABEL = "2026-11-05 11:00:00 UTC";
const BOOK_ID = "e2e_book";

function rateLimitResponse(headers: Record<string, string> = {}): Response {
  return new Response("", { status: 429, headers });
}

function audioResponse(): Response {
  const wav = pcmToWav(Buffer.alloc(2 * 24000 * 2, 0), 24000).toString("base64");
  return new Response(JSON.stringify({ steps: [{ content: [{ mime_type: "audio/wav", data: wav }] }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function makeBook(id: string): BookState {
  return {
    id,
    chatId: 100,
    threadId: 200,
    userId: 42,
    title: "E2E Book",
    format: "txt",
    sourcePath: "",
    voice: { provider: "gemini", model: "gemini-3.8-flash-tts", voice: "Kore" },
    chapters: [{ index: 0, title: "Chapter 1", charCount: 18, status: "pending" }],
    nextChapterIndex: 0,
    awaitingContinue: false,
    updatedAt: NOW,
  };
}

type FlowApi = Parameters<typeof runBookFlow>[0];
function makeApi() {
  const api = {
    sendMessage: vi.fn().mockResolvedValue({ message_id: 100 }),
    sendAudio: vi.fn().mockResolvedValue({ message_id: 200 }),
    editMessageText: vi.fn().mockResolvedValue(true),
    deleteMessage: vi.fn().mockResolvedValue(true),
  };
  return api as typeof api & FlowApi;
}

function failureTexts(api: { sendMessage: ReturnType<typeof vi.fn> }): string[] {
  return api.sendMessage.mock.calls.map((call) => String(call[1]));
}

describe("book key pool end to end", () => {
  useIsolatedScratchDir();
  let dir: string;
  let cooldownFile: string;
  let savedPrimary: string;
  let savedKeysDir: string;
  let savedTimezone: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "key-e2e-"));
    cooldownFile = path.join(dir, "cooldowns.json");
    stores.current = new KeyCooldownStore(cooldownFile);

    savedPrimary = config.tts.geminiApiKey;
    savedKeysDir = config.tts.geminiKeysDir;
    savedTimezone = config.timezone;
    process.env.OPENCODE_TELEGRAM_HOME = dir;
    resetKeyGateStateForTests();
    config.tts.geminiApiKey = PRIMARY;
    config.tts.geminiKeysDir = await writePoolDir();
    config.timezone = "UTC";
    stores.current = new KeyCooldownStore(cooldownFile);

    resetBookProgressState();
    initBookProgressState(path.join(dir, "book-state.json"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(encodePcmToOgg).mockResolvedValue(validTestOgg);

    const chaptersDir = path.join(getBookDataDir(BOOK_ID), "chapters");
    await mkdir(chaptersDir, { recursive: true });
    await writeFile(path.join(chaptersDir, "chapter-0.txt"), "Short chapter text", "utf8");
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.OPENCODE_TELEGRAM_HOME;
    config.tts.geminiApiKey = savedPrimary;
    config.tts.geminiKeysDir = savedKeysDir;
    config.timezone = savedTimezone;
    resetBookProgressState();
    await rm(dir, { recursive: true, force: true });
  });

  async function writePoolDir(): Promise<string> {
    const keysDir = path.join(dir, "pool");
    await mkdir(keysDir, { recursive: true, mode: 0o700 });
    const file = path.join(keysDir, "key.json");
    await writeFile(file, JSON.stringify({ gemini_api_key: POOL_KEY }));
    await chmod(file, 0o600);
    return keysDir;
  }

  function readCooldowns(): Record<string, { cooldownUntil: string; source: string }> {
    return JSON.parse(readFileSync(cooldownFile, "utf8")).cooldowns;
  }

  it("429 with Retry-After persists the cooldown for the cooling key and records it before rotating", async () => {
    saveBook(makeBook(BOOK_ID));
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));
    fetchMock.mockResolvedValueOnce(audioResponse());

    const api = makeApi();
    await runBookFlow(api, BOOK_ID);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ "x-goog-api-key": PRIMARY });
    expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ "x-goog-api-key": POOL_KEY });
    expect(readCooldowns()[await keyIdFor(config.tts.geminiKeysDir, PRIMARY, PRIMARY, dir)]).toEqual({ cooldownUntil: RETRY_AFTER_UNTIL, source: "retry-after" });
    expect(getBook(BOOK_ID)?.chapters[0].status).toBe("done");
  });

  it("429 without timing records the 60-minute ESTIMATED cooldown", async () => {
    config.tts.geminiKeysDir = "";
    saveBook(makeBook(BOOK_ID));
    fetchMock.mockResolvedValueOnce(rateLimitResponse());

    const api = makeApi();
    await runBookFlow(api, BOOK_ID);

    expect(existsSync(cooldownFile)).toBe(true);
    expect(readCooldowns()[await keyIdFor(config.tts.geminiKeysDir, PRIMARY, PRIMARY, dir)]).toEqual({ cooldownUntil: ESTIMATED_UNTIL, source: "estimated" });
    expect(failureTexts(api).join("\n")).toContain(ESTIMATED_LABEL);

    const keyboard = await buildKeyChooserKeyboard(getBook(BOOK_ID)!, stores.current!, NOW);
    const labels = keyboard.inline_keyboard.flat().map((button) => button.text);
    expect(labels.some((text) => text.includes("ESTIMATED") && text.includes(ESTIMATED_LABEL))).toBe(true);
  });

  it("automatically rotates to an available key after a 429 and continues voicing the book", async () => {
    saveBook(makeBook(BOOK_ID));
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));
    fetchMock.mockResolvedValueOnce(audioResponse());

    const api = makeApi();
    await runBookFlow(api, BOOK_ID);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ "x-goog-api-key": PRIMARY });
    expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ "x-goog-api-key": POOL_KEY });
    expect(getBook(BOOK_ID)?.chapters[0]?.status).toBe("done");
    expect(api.sendAudio).toHaveBeenCalled();
    expect(failureTexts(api).join("\n")).not.toContain(t("book.status.failed", { current: 1, title: "Chapter 1", error: "" }));
  });

  it("pauses with the cooldown message when no key is available to rotate to", async () => {
    config.tts.geminiKeysDir = "";
    saveBook(makeBook(BOOK_ID));
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));

    const api = makeApi();
    await runBookFlow(api, BOOK_ID);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getBook(BOOK_ID)?.status).toBe("paused");
    expect(failureTexts(api).join("\n")).toContain(RETRY_AFTER_LABEL);
  });

  it("fails closed when the cooldown cannot be written: the key stays blocked and no chooser is offered", async () => {
    // A regular file where the store directory should be makes every write fail.
    const blocker = path.join(dir, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    stores.current = new KeyCooldownStore(path.join(blocker, "cooldowns.json"));

    saveBook(makeBook(BOOK_ID));
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));

    const api = makeApi();
    await runBookFlow(api, BOOK_ID);

    const failure = failureTexts(api).join("\n");
    expect(failure).toContain(RETRY_AFTER_LABEL);
    expect(failure).toContain(t("book.key.not_durable"));
    // No chooser: the failure message carries only the retry/skip actions, never key-selection callbacks.
    expect(JSON.stringify(api.sendMessage.mock.calls)).not.toContain(":k:");
    // The cooldown still blocks the key in this process, before any further network request.
    expect((await stores.current.getAvailability(await keyIdFor(config.tts.geminiKeysDir, PRIMARY, PRIMARY, dir), NOW)).available).toBe(false);
  });

  it("does not rotate when the 429 cooldown is not durable: the typed error surfaces without trying another key", async () => {
    const blocker = path.join(dir, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    stores.current = new KeyCooldownStore(path.join(blocker, "cooldowns.json"));
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));

    const error = await synthesizeSubChunk("Short chapter text", {
      model: "gemini-3.8-flash-tts",
      voice: "Kore",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BookGeminiKeyCoolingError);
    expect((error as BookGeminiKeyCoolingError).durable).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ "x-goog-api-key": PRIMARY });
  });

  it("a later sub-chunk of the same book uses the rotated key instead of the cooling selected primary", async () => {
    fetchMock.mockResolvedValueOnce(rateLimitResponse({ "retry-after": String(RETRY_AFTER_SEC) }));
    fetchMock.mockResolvedValueOnce(audioResponse());
    fetchMock.mockResolvedValueOnce(audioResponse());

    // Book keeps the primary selection (keyId undefined) after the first sub-chunk rotated.
    await synthesizeSubChunk("Short chapter text", { model: "gemini-3.8-flash-tts", voice: "Kore" });
    const second = await synthesizeSubChunk("Short chapter text", { model: "gemini-3.8-flash-tts", voice: "Kore" });

    expect(second.wav.length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1]?.headers).toMatchObject({ "x-goog-api-key": POOL_KEY });
  });
});
