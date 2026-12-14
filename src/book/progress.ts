import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InlineKeyboard } from "grammy";
import type { BookState } from "./types.js";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { normalizeTitle } from "./text-utils.js";
import { ARTIFACT_IMAGES_DIR, ARTIFACTS_FILE, hasUndeliveredArtifacts } from "./artifacts.js";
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
type SafetyCheckpoint = `original:${number}` | `translated:${number}`;
const failedSafetyCheckpoints = new Map<string, Set<SafetyCheckpoint>>();
const safetyCheckpointSnapshots = new Map<string, Map<SafetyCheckpoint, {
  sentGroups: number[] | undefined;
  ambiguousGroups: number[] | undefined;
}>>();
const failedFinalAlbumSafetyCheckpoints = new Set<string>();

type AlbumFields = Pick<StoredBookState, "finalAlbumPhase" | "finalAlbumRejectedGroup" | "finalAlbumSentGroups" | "finalAlbumUnknownGroup" | "finalAlbumComplete" | "status">;
const albumFieldsLastPersisted = new Map<string, AlbumFields>();

function albumFieldsOf(book: StoredBookState): AlbumFields {
  return {
    finalAlbumPhase: book.finalAlbumPhase,
    finalAlbumRejectedGroup: book.finalAlbumRejectedGroup,
    finalAlbumSentGroups: book.finalAlbumSentGroups,
    finalAlbumUnknownGroup: book.finalAlbumUnknownGroup,
    finalAlbumComplete: book.finalAlbumComplete,
    status: book.status,
  };
}

function rememberAlbumFieldsLastPersisted(persisted: ReadonlyMap<string, StoredBookState> = booksById): void {
  albumFieldsLastPersisted.clear();
  for (const [bookId, book] of persisted) albumFieldsLastPersisted.set(bookId, albumFieldsOf(book));
}

/** Album resolution is written by the CLI (book-album-resolve, book-mark-delivered) into the same file; adopt it instead of overwriting. */
function adoptAlbumFieldsChangedOnDisk(): void {
  if (!storagePath) return;
  let disk: Partial<PersistedState>;
  try {
    disk = JSON.parse(fs.readFileSync(storagePath, "utf8")) as Partial<PersistedState>;
  } catch {
    return;
  }
  for (const [bookId, diskBook] of Object.entries(disk.books ?? {})) {
    const memoryBook = booksById.get(bookId);
    const lastPersisted = albumFieldsLastPersisted.get(bookId);
    if (!memoryBook || !lastPersisted) continue;
    const diskFields = albumFieldsOf(diskBook);
    if (JSON.stringify(diskFields) === JSON.stringify(lastPersisted)) continue;
    Object.assign(memoryBook, diskFields);
    logger.info(`[BookProgress] Adopted album state written to disk for book ${bookId}`);
  }
}

function rememberFailedSafetyCheckpoints(
  books: ReadonlyMap<string, StoredBookState> = booksById,
): void {
  for (const [bookId, book] of books) {
    if (book.finalAlbumPhase === "album_needs_operator_check" && !book.finalAlbumSentGroups?.length) {
      failedFinalAlbumSafetyCheckpoints.add(bookId);
    }
    const groups = failedSafetyCheckpoints.get(bookId) ?? new Set<SafetyCheckpoint>();
    if (book.telegramChapterAudioInFlightGroup !== undefined)
      {
        const groupIndex = book.telegramChapterAudioInFlightGroup;
        const checkpoint: SafetyCheckpoint = `original:${groupIndex}`;
        groups.add(checkpoint);
        const snapshots = safetyCheckpointSnapshots.get(bookId) ?? new Map();
        if (!snapshots.has(checkpoint)) snapshots.set(checkpoint, {
          sentGroups: book.telegramChapterAudioSentGroups,
          ambiguousGroups: book.telegramChapterAudioAmbiguousGroups,
        });
        safetyCheckpointSnapshots.set(bookId, snapshots);
      }
    for (const [chapterIndex, chapter] of Object.entries(book.translatedChapters ?? {})) {
      if (chapter.inFlightGroup !== undefined) groups.add(`translated:${Number(chapterIndex)}`);
    }
    if (groups.size === 0) continue;
    failedSafetyCheckpoints.set(bookId, groups);
  }
}

function preserveFailedSafetyCheckpoints(
  books: ReadonlyMap<string, StoredBookState>,
): Map<string, StoredBookState> {
  return new Map(
    [...books].map(([bookId, book]) => {
      const protectedBook = { ...book };
      const translatedSafetyGroups = new Set(protectedBook.translatedAudioSafetyGroups ?? []);
      if (protectedBook.translatedAudioInFlightGroup !== undefined &&
          protectedBook.translatedAudioSafetyGroups?.includes(protectedBook.translatedAudioInFlightGroup)) {
        translatedSafetyGroups.add(protectedBook.translatedAudioInFlightGroup);
      }
      if (translatedSafetyGroups.size > 0) {
        protectedBook.translatedAudioSafetyGroups = [...translatedSafetyGroups].sort((a, b) => a - b);
        protectedBook.translatedAudioAmbiguousGroups = [...new Set([
          ...(protectedBook.translatedAudioAmbiguousGroups ?? []),
          ...translatedSafetyGroups,
        ])].sort((a, b) => a - b);
        if (protectedBook.translatedAudioRetryConfirmationRequired !== false) {
          protectedBook.translatedAudioRetryConfirmationRequired = true;
        }
      }
      if (failedFinalAlbumSafetyCheckpoints.has(bookId)) {
        protectedBook.finalAlbumPhase = "album_needs_operator_check";
        protectedBook.status = "paused";
        protectedBook.awaitingContinue = true;
        protectedBook.autoContinue = false;
      }
      const ambiguousGroups = new Set(protectedBook.telegramChapterAudioAmbiguousGroups ?? []);
      for (const checkpoint of failedSafetyCheckpoints.get(bookId) ?? []) {
        const [type, indexText] = checkpoint.split(":");
        const groupIndex = Number(indexText);
        if (type === "translated") {
          const chapter = protectedBook.translatedChapters?.[groupIndex];
          if (chapter) protectedBook.translatedChapters = {
            ...protectedBook.translatedChapters,
            [groupIndex]: { ...chapter, inFlightGroup: groupIndex },
          };
          continue;
        }
        protectedBook.telegramChapterAudioInFlightGroup = groupIndex;
        ambiguousGroups.add(groupIndex);
        const safetySnapshot = safetyCheckpointSnapshots.get(bookId)?.get(checkpoint);
        if (safetySnapshot) {
          const sentGroups = new Set(safetySnapshot.sentGroups ?? []);
          sentGroups.delete(groupIndex);
          protectedBook.telegramChapterAudioSentGroups = [...sentGroups].sort(
            (left, right) => left - right,
          );
          for (const ambiguousGroup of safetySnapshot.ambiguousGroups ?? []) {
            ambiguousGroups.add(ambiguousGroup);
          }
        }
      }
      if (ambiguousGroups.size > 0)
        protectedBook.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort(
          (left, right) => left - right,
        );
      return [bookId, protectedBook];
    }),
  );
}

function threadKey(chatId: number, threadId: number): string {
  return `${chatId}:${threadId}`;
}

function writeStateNow(critical = false): Map<string, StoredBookState> | false {
  if (!storagePath) {
    if (critical) throw new Error("Book progress storage is not initialized");
    return false;
  }

  adoptAlbumFieldsChangedOnDisk();
  const snapshot = preserveFailedSafetyCheckpoints(booksById);
  const state: PersistedState = { books: Object.fromEntries(snapshot) };
  const tmpPath = `${storagePath}.tmp`;

  try {
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmpPath, storagePath);
    rememberAlbumFieldsLastPersisted(snapshot);
    return snapshot;
  } catch (error) {
    if (critical)
      rememberFailedSafetyCheckpoints(
        preserveFailedSafetyCheckpoints(new Map(Object.entries(state.books))),
      );
    if (critical) {
      for (const [bookId, book] of Object.entries(state.books)) {
        const groupIndex = book.telegramChapterAudioInFlightGroup;
        if (groupIndex === undefined) continue;
        const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
        sentGroups.delete(groupIndex);
        const ambiguousGroups = new Set(book.telegramChapterAudioAmbiguousGroups ?? []);
        ambiguousGroups.add(groupIndex);
        for (const safetyGroup of failedSafetyCheckpoints.get(bookId) ?? []) {
          if (safetyGroup.startsWith("original:")) {
            ambiguousGroups.add(Number(safetyGroup.slice("original:".length)));
          }
        }
        const snapshots = safetyCheckpointSnapshots.get(bookId) ?? new Map();
        snapshots.set(`original:${groupIndex}`, {
          sentGroups: [...sentGroups].sort((left, right) => left - right),
          ambiguousGroups: [...ambiguousGroups].sort((left, right) => left - right),
        });
        safetyCheckpointSnapshots.set(bookId, snapshots);
      }
    }
    if (critical) {
      for (const book of Object.values(state.books)) {
        if (book.finalAlbumSendingGroup !== undefined || (book.finalAlbumPhase === "album_needs_operator_check" && !book.finalAlbumSentGroups?.length)) {
          failedFinalAlbumSafetyCheckpoints.add(book.id);
        }
      }
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch (cleanupError) {
      logger.warn("[BookProgress] Failed to remove temporary book state", cleanupError);
    }
    logger.warn("[BookProgress] Failed to persist book state", error);
    if (critical) throw error;
    return false;
  }
}

function schedulePersist(): void {
  if (!storagePath || persistTimer || failedSafetyCheckpoints.size > 0) return;

  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStateNow();
  }, PERSIST_DELAY_MS);
  persistTimer.unref();
}

export function initBookProgressState(filePath: string): void {
  if (storagePath !== filePath) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    booksById.clear();
    booksByThread.clear();
  }
  storagePath = filePath;
    failedSafetyCheckpoints.clear();
    safetyCheckpointSnapshots.clear();
  failedFinalAlbumSafetyCheckpoints.clear();
  albumFieldsLastPersisted.clear();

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
    rememberAlbumFieldsLastPersisted();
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
  if (!book.chapters)
    return {
      ...book,
      title: normalizeTitle(book.title ?? ""),
      translationEnabled: book.translationEnabled ?? false,
      translatedChapters: book.translatedChapters ?? {},
    };
  return {
    ...book,
    title: normalizeTitle(book.title ?? ""),
    translationEnabled: book.translationEnabled ?? false,
    translatedChapters: book.translatedChapters ?? {},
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
  const persistedSnapshot = writeStateNow(critical);
  if (persistedSnapshot && critical) {
    for (const [bookId, groups] of failedSafetyCheckpoints) {
      const persistedBook = persistedSnapshot.get(bookId);
      const sourceBook = booksById.get(bookId);
      for (const checkpoint of groups) {
        const [type, indexText] = checkpoint.split(":");
        const groupIndex = Number(indexText);
        if (type === "translated") {
          const translatedInFlight = Object.values(persistedBook?.translatedChapters ?? {}).some(
            (chapter) => chapter.inFlightGroup === groupIndex,
          );
          if (translatedInFlight) continue;
          groups.delete(checkpoint);
          safetyCheckpointSnapshots.get(bookId)?.delete(checkpoint);
        } else if (sourceBook?.telegramChapterAudioInFlightGroup === groupIndex) {
          groups.delete(checkpoint);
          safetyCheckpointSnapshots.get(bookId)?.delete(checkpoint);
        } else if (
          persistedBook?.telegramChapterAudioInFlightGroup !== groupIndex ||
          !persistedBook.telegramChapterAudioAmbiguousGroups?.includes(groupIndex)
        ) {
          groups.delete(checkpoint);
          safetyCheckpointSnapshots.get(bookId)?.delete(checkpoint);
        }
      }
      if (groups.size === 0) safetyCheckpointSnapshots.delete(bookId);
      if (groups.size === 0) failedSafetyCheckpoints.delete(bookId);
    }
    for (const bookId of failedFinalAlbumSafetyCheckpoints) {
      const persistedBook = persistedSnapshot.get(bookId);
      if (persistedBook?.finalAlbumPhase === "album_needs_operator_check" && persistedBook.status === "paused") {
        failedFinalAlbumSafetyCheckpoints.delete(bookId);
      }
    }
  }
}

export function cancelScheduledBookProgressWrite(): void {
  if (!persistTimer) return;
  clearTimeout(persistTimer);
  persistTimer = null;
}

export function resetBookProgressState(): void {
  booksById.clear();
  booksByThread.clear();
  albumFieldsLastPersisted.clear();
  storagePath = null;
  failedSafetyCheckpoints.clear();
  safetyCheckpointSnapshots.clear();
  failedFinalAlbumSafetyCheckpoints.clear();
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
  if (state.translatedAudioInFlightGroup !== undefined) {
    const safetyGroups = new Set(state.translatedAudioSafetyGroups ?? []);
    if (state.translatedAudioRetryConfirmationRequired === true || state.translatedAudioAmbiguousGroups?.includes(state.translatedAudioInFlightGroup)) {
      safetyGroups.add(state.translatedAudioInFlightGroup);
    }
    state.translatedAudioSafetyGroups = [...safetyGroups].sort((a, b) => a - b);
  }
  state.updatedAt = Date.now();
  booksById.set(state.id, state);
  booksByThread.set(threadKey(state.chatId, state.threadId), state.id);
  if (
    state.finalAlbumPhase !== "album_delivery_ambiguous" &&
    state.finalAlbumPhase !== "album_needs_operator_check" &&
    state.finalAlbumPhase !== "manual_album_retry_requested" &&
    state.telegramChapterAudioInFlightGroup === undefined &&
    !state.telegramChapterAudioAmbiguousGroups?.length &&
    state.translatedAudioInFlightGroup === undefined &&
    !state.translatedAudioAmbiguousGroups?.length &&
    !Object.values(state.translatedChapters ?? {}).some(
      (chapter) => chapter.inFlightGroup !== undefined || chapter.retryConfirmationRequired,
    )
  )
    schedulePersist();
}

export function updateBookState(state: StoredBookState): void {
  saveBook(state);
  flushBookProgressState(true);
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

export async function cleanupBookFiles(
  bookId: string,
  options?: { retainChapterText?: boolean },
): Promise<void> {
  const dir = getBookDataDir(bookId);
  try {
    if (!fs.existsSync(dir)) return;
    const book = booksById.get(bookId);
    const retainText = options?.retainChapterText ?? book !== undefined;
    const keep = new Set<string>(retainText ? ["chapters"] : []);
    // A live book keeps its artifacts file, page images and source PDF until the artifact group at the end is delivered.
    if (book && hasUndeliveredArtifacts(dir)) {
      for (const name of [ARTIFACTS_FILE, ARTIFACT_IMAGES_DIR, path.basename(book.sourcePath)]) if (name) keep.add(name);
    }
    if (keep.size > 0) {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (keep.has(entry.name)) continue;
        await fs.promises.rm(path.join(dir, entry.name), { recursive: true, force: true });
      }
    } else {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    logger.warn(`[BookProgress] Failed to clean up book directory ${dir}`, error);
  }
}

export async function resumeRunningBooks(api: {
  sendMessage: (chatId: number, text: string, other?: Record<string, unknown>) => Promise<unknown>;
}): Promise<number> {
  let resumedCount = 0;

  for (const book of booksById.values()) {
    if (
      book.finalAlbumPhase === "publishing_final_album" ||
      book.finalAlbumPhase === "manual_album_retry_requested" ||
      book.finalAlbumPhase === "album_delivery_ambiguous"
    ) {
      const rejectedGroup = book.finalAlbumRejectedGroup;
      book.finalAlbumPhase = book.finalAlbumPhase !== "publishing_final_album" && rejectedGroup !== undefined
        ? "album_group_rejected"
        : "album_needs_operator_check";
      if (book.finalAlbumPhase === "album_needs_operator_check" && book.finalAlbumUnknownGroup === undefined) {
        book.finalAlbumUnknownGroup = book.finalAlbumSendingGroup ?? book.finalAlbumSentGroups?.length ?? 0;
      }
      book.status = "paused";
      book.awaitingContinue = true;
      book.autoContinue = false;
      saveBook(book);
      let durable = false;
      try {
        flushBookProgressState(true);
        durable = true;
      } catch (error) {
        logger.error("[BookProgress] Could not persist migrated album recovery state", error);
      }
      try {
        const durableKey = book.finalAlbumPhase === "album_group_rejected"
          ? "book.status.album_group_rejected"
          : "book.status.album_checkpoint_ambiguous";
        await api.sendMessage(book.chatId, t(
          durable ? durableKey : "book.status.album_checkpoint_unpersisted",
        ), {
          message_thread_id: book.threadId,
          ...(durable && book.finalAlbumPhase === "album_group_rejected" ? {
            reply_markup: new InlineKeyboard().text(
              t("book.button.retry"),
              `${BOOK_CALLBACK_PREFIX}${book.id}:retry`,
            ),
          } : {}),
        });
      } catch (error) {
        logger.warn(
          `[BookProgress] Failed to notify topic ${book.threadId} about manual album retry`,
          error,
        );
      }
      continue;
    }
    const hasRunningChapter = book.chapters?.some((c) => c.status === "running");
    for (const [chapterIndex, translated] of Object.entries(book.translatedChapters ?? {})) {
      if (translated.state === "running") {
        book.translatedChapters = {
          ...(book.translatedChapters ?? {}),
          [chapterIndex]: { ...translated, state: "failed" },
        };
      }
    }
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
