import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InlineKeyboard } from "grammy";
import type { BookState } from "./types.js";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { normalizeTitle } from "./text-utils.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

const PERSIST_DELAY_MS = 1_000;

export type BookFlowStatus = "awaiting_file" | "configuring" | "running" | "paused" | "done";

export interface StoredBookState extends BookState {
  status?: BookFlowStatus;
  autoContinue?: boolean;
  statusMessageId?: number;
  sessionId?: string;
  serverId?: string;
}

interface PersistedState {
  books: Record<string, StoredBookState>;
}

const booksById = new Map<string, StoredBookState>();
const booksByThread = new Map<string, string>(); // "chatId:threadId" -> bookId

let storagePath: string | null = null;
let persistTimer: NodeJS.Timeout | null = null;

function threadKey(chatId: number, threadId: number): string {
  return `${chatId}:${threadId}`;
}

function writeStateNow(critical = false): boolean {
  if (!storagePath) {
    if (critical) throw new Error("Book progress storage is not initialized");
    return false;
  }

  const state: PersistedState = {
    books: Object.fromEntries(booksById),
  };
  const tmpPath = `${storagePath}.tmp`;

  try {
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmpPath, storagePath);
    return true;
  } catch (error) {
    logger.warn("[BookProgress] Failed to persist book state", error);
    if (critical) throw error;
    return false;
  }
}

function schedulePersist(): void {
  if (!storagePath || persistTimer) return;

  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStateNow();
  }, PERSIST_DELAY_MS);
  persistTimer.unref();
}

export function initBookProgressState(filePath: string): void {
  storagePath = filePath;

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedState>;

    for (const [id, book] of Object.entries(parsed.books ?? {})) {
      if (book && typeof book.chatId === "number" && typeof book.threadId === "number") {
        const healed = healStoredTitles(book);
        booksById.set(id, healed);
        booksByThread.set(threadKey(healed.chatId, healed.threadId), id);
      }
    }
    logger.info(`[BookProgress] Loaded ${booksById.size} book states from ${filePath}`);
    cleanupStaleBooks();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn("[BookProgress] Failed to load book progress state", error);
    }
  }
}

/**
 * Books stored before titles were normalized may hold newlines (from <p> markup).
 * Single-line titles are restored here so pending chapters can be sent without a re-upload.
 */
export function healStoredTitles(book: StoredBookState): StoredBookState {
  if (!book.chapters) return { ...book, title: normalizeTitle(book.title ?? "") };
  return {
    ...book,
    title: normalizeTitle(book.title ?? ""),
    chapters: book.chapters.map((chapter) => ({
      ...chapter,
      title: normalizeTitle(chapter.title) || chapter.title,
    })),
  };
}

export function flushBookProgressState(critical = false): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  writeStateNow(critical);
}

export function cancelScheduledBookProgressWrite(): void {
  if (!persistTimer) return;
  clearTimeout(persistTimer);
  persistTimer = null;
}

export function resetBookProgressState(): void {
  booksById.clear();
  booksByThread.clear();
  storagePath = null;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

export function getBook(id: string): StoredBookState | undefined {
  return booksById.get(id);
}

export function getBookByThread(chatId: number, threadId: number): StoredBookState | undefined {
  const id = booksByThread.get(threadKey(chatId, threadId));
  return id ? booksById.get(id) : undefined;
}

export function saveBook(state: StoredBookState): void {
  state.updatedAt = Date.now();
  booksById.set(state.id, state);
  booksByThread.set(threadKey(state.chatId, state.threadId), state.id);
  if (state.finalAlbumPhase !== "album_delivery_ambiguous" && state.finalAlbumPhase !== "manual_album_retry_requested") schedulePersist();
}

export function listBooks(): StoredBookState[] {
  return [...booksById.values()];
}

export const BOOK_STALE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function cleanupStaleBooks(ttlMs = BOOK_STALE_TTL_MS): number {
  const now = Date.now();
  let cleaned = 0;
  for (const [id, book] of booksById.entries()) {
    if (book.updatedAt && now - book.updatedAt > ttlMs) {
      booksByThread.delete(threadKey(book.chatId, book.threadId));
      booksById.delete(id);
      void cleanupBookFiles(id);
      cleaned += 1;
    }
  }
  if (cleaned > 0) {
    schedulePersist();
    logger.info(`[BookProgress] Cleaned up ${cleaned} stale book(s)`);
  }
  return cleaned;
}

export function deleteBook(id: string): void {
  const existing = booksById.get(id);
  if (existing) {
    booksByThread.delete(threadKey(existing.chatId, existing.threadId));
    booksById.delete(id);
    schedulePersist();
    void cleanupBookFiles(id);
  }
}

export function getBookDataDir(bookId: string): string {
  const scratchRoot =
    process.env.OPENCODE_SCRATCH_DIR ||
    (fs.existsSync("/var/opt/opencode-scratch")
      ? "/var/opt/opencode-scratch"
      : path.join(os.tmpdir(), "opencode-scratch"));
  return path.join(scratchRoot, "book", bookId);
}

export async function cleanupBookFiles(bookId: string): Promise<void> {
  const dir = getBookDataDir(bookId);
  try {
    if (fs.existsSync(dir)) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    logger.warn(`[BookProgress] Failed to clean up book directory ${dir}`, error);
  }
}

export async function resumeRunningBooks(api: {
  sendMessage: (
    chatId: number,
    text: string,
    other?: Record<string, unknown>,
  ) => Promise<unknown>;
}): Promise<number> {
  let resumedCount = 0;

  for (const book of booksById.values()) {
    if (book.finalAlbumPhase === "publishing_final_album" || book.finalAlbumPhase === "manual_album_retry_requested") {
      book.finalAlbumPhase = "album_delivery_ambiguous";
      book.status = "paused";
      book.awaitingContinue = true;
      book.autoContinue = false;
      saveBook(book);
      flushBookProgressState(true);
      const retryKeyboard = new InlineKeyboard().text(
        t("book.button.retry"),
        `${BOOK_CALLBACK_PREFIX}${book.id}:retry`,
      );
      try {
        await api.sendMessage(
          book.chatId,
          t("book.status.album_checkpoint_ambiguous"),
          {
            message_thread_id: book.threadId,
            reply_markup: retryKeyboard,
          },
        );
      } catch (error) {
        logger.warn(`[BookProgress] Failed to notify topic ${book.threadId} about manual album retry`, error);
      }
      continue;
    }
    const hasRunningChapter = book.chapters?.some((c) => c.status === "running");
    if (book.status === "running" || hasRunningChapter) {
      if (book.chapters) {
        for (const chapter of book.chapters) {
          if (chapter.status === "running") {
            chapter.status = "pending";
          }
        }
      }
      book.status = "paused";
      book.awaitingContinue = true;
      book.autoContinue = false;
      saveBook(book);
      resumedCount += 1;

      const resumeKeyboard = new InlineKeyboard().text(
        t("book.button.next"),
        `${BOOK_CALLBACK_PREFIX}${book.id}:next`,
      );

      try {
        await api.sendMessage(
          book.chatId,
          t("book.status.restarted", {
            current: book.nextChapterIndex + 1,
            title: book.title || book.id,
          }),
          {
            message_thread_id: book.threadId,
            reply_markup: resumeKeyboard,
          },
        );
      } catch (err) {
        logger.warn(`[BookProgress] Failed to notify topic ${book.threadId} on resume`, err);
      }
    }
  }

  if (resumedCount > 0) {
    logger.info(`[BookProgress] Resumed ${resumedCount} interrupted book(s)`);
  }
  return resumedCount;
}
