import { InputFile, InputMediaBuilder, type Context } from "grammy";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { GrammyError } from "grammy";
import { t } from "../i18n/index.js";
import { flushBookProgressState, getBookDataDir, saveBook, updateBookState, type StoredBookState } from "./progress.js";
import { validateTelegramAudioRecords, type TelegramAudioRecord } from "./telegram-audio-records.js";
import { buildAlbumBatches } from "./final-album.js";
import { formatChapterAudioFileName, truncateCodePoints } from "./text-utils.js";
import { logger } from "../utils/logger.js";
import { fullChapterOggPath, isValidOggAudio } from "./chapter-audio.js";
import { convertAudio } from "../tts/audio-converter.js";
import { config } from "../config.js";

const execFileAsync = promisify(execFile);

export class BookMergeError extends Error {
  constructor(readonly kind: "invalid" | "too_large" | "ambiguous" | "failed", message: string) {
    super(message);
    this.name = "BookMergeError";
  }
}

async function buildMediaGroup(
  book: StoredBookState,
  chapters: readonly StoredBookState["chapters"][number][],
  records: NonNullable<ReturnType<typeof validateTelegramAudioRecords>>,
  groupIndex: number,
) {
  return Promise.all(chapters.map(async (chapter, position) => {
    const record = records[chapter.index];
    if (!record) throw new BookMergeError("invalid", "Chapter audio record is missing");
    return InputMediaBuilder.audio(await getAlbumMedia(book, chapter, record), {
      title: truncateCodePoints(chapter.title, 64),
      performer: truncateCodePoints(book.title, 64),
      ...(position === 0 ? { caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }) } : {}),
    });
  }));
}

type AlbumChapter = Pick<StoredBookState["chapters"][number], "index" | "title">;

async function getAlbumMedia(
  book: StoredBookState,
  chapter: AlbumChapter,
  record: NonNullable<ReturnType<typeof validateTelegramAudioRecords>>[number],
): Promise<string | InputFile> {
  if (record.fileId) return record.fileId;
  let ogg: Buffer;
  try {
    ogg = await fs.readFile(fullChapterOggPath(getBookDataDir(book.id), chapter.index));
  } catch {
    const storedFileId = book.telegramChapterAudioState?.[chapter.index]?.fileId;
    if (storedFileId) return storedFileId;
    throw new BookMergeError("invalid", `Chapter ${chapter.index + 1} was delivered (message ${record.messageId}) but reusable Telegram metadata and saved OGG are unavailable`);
  }
  if (!(await isValidOggAudio(ogg))) throw new BookMergeError("invalid", `Saved OGG for delivered chapter ${chapter.index + 1} is invalid`);
  return uploadAlbumAudio(book, chapter, ogg);
}

export async function getChapterAlbumMedia(
  book: StoredBookState,
  chapter: AlbumChapter,
  record: TelegramAudioRecord | undefined,
): Promise<string | InputFile> {
  if (record) return getAlbumMedia(book, chapter, record);
  try {
    const ogg = await fs.readFile(fullChapterOggPath(getBookDataDir(book.id), chapter.index));
    if (!(await isValidOggAudio(ogg))) throw new BookMergeError("invalid", `Saved OGG for chapter ${chapter.index + 1} is invalid`);
    return await uploadAlbumAudio(book, chapter, ogg);
  } catch (error) {
    const storedFileId = book.telegramChapterAudioState?.[chapter.index]?.fileId;
    if (storedFileId) return storedFileId;
    throw error;
  }
}

async function probeSourceBitrate(ogg: Buffer, bookId: string): Promise<number> {
  const dataDir = getBookDataDir(bookId);
  await fs.mkdir(dataDir, { recursive: true });
  const directory = await fs.mkdtemp(path.join(dataDir, "album-bitrate-"));
  const sourcePath = path.join(directory, "source.ogg");
  try {
    await fs.writeFile(sourcePath, ogg);
    const ffprobePath = config.tts.ffmpegPath.replace(/ffmpeg(?=(\.exe)?$)/, "ffprobe");
    const { stdout } = await execFileAsync(ffprobePath, ["-v", "error", "-show_entries", "format=bit_rate", "-of", "default=noprint_wrappers=1:nokey=1", sourcePath]);
    const bitrate = Number(stdout.trim());
    if (!Number.isInteger(bitrate) || bitrate <= 0) throw new BookMergeError("invalid", "Source audio bitrate is unavailable");
    return bitrate;
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function uploadAlbumAudio(
  book: StoredBookState,
  chapter: AlbumChapter,
  ogg: Buffer,
): Promise<InputFile> {
  const converted = await convertAudio(ogg, "audio/ogg", "m4a", {
    audioBitrate: await probeSourceBitrate(ogg, book.id),
    seekableOutput: true,
    tempDir: getBookDataDir(book.id),
  });
  const fileName = formatChapterAudioFileName({ chapterNumber: chapter.index + 1, chapterTitle: chapter.title, bookTitle: book.title })
    .replace(/\.ogg$/, ".m4a");
  return new InputFile(converted.buffer, fileName);
}

export async function mergeDeliveredBookAudio(api: Context["api"], book: StoredBookState, retryAmbiguousGroups: ReadonlySet<number> = new Set()): Promise<{ complete: boolean }> {
  const records = validateTelegramAudioRecords(book.telegramChapterAudio, book.telegramChapterAudioState, book.chapters.length);
  if (!records || book.chapters.some((chapter, index) => chapter.index !== index)) {
    throw new BookMergeError("invalid", "Chapter audio records are incomplete");
  }
  const batches = buildAlbumBatches(book.chapters);
  const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
  const ambiguousGroups = new Set(book.telegramChapterAudioAmbiguousGroups ?? []);
  const mediaGroups = new Map<number, Awaited<ReturnType<typeof buildMediaGroup>>>();
  const interruptedGroup = book.telegramChapterAudioInFlightGroup;
  const interruptedRetryConfirmed = interruptedGroup !== undefined && retryAmbiguousGroups.has(interruptedGroup);
  const interruptedWasAmbiguous = interruptedGroup !== undefined && ambiguousGroups.has(interruptedGroup);
  if (interruptedGroup !== undefined && !interruptedRetryConfirmed) ambiguousGroups.add(interruptedGroup);
  const confirmedRetryGroups = new Set(
    [...retryAmbiguousGroups].filter((groupIndex) => ambiguousGroups.has(groupIndex) || groupIndex === interruptedGroup),
  );
  const blockedInterruptedGroup = interruptedGroup !== undefined && !interruptedRetryConfirmed;
  if (blockedInterruptedGroup) {
    if (!interruptedWasAmbiguous) {
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = interruptedGroup;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (error) {
        throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint interrupted audio group");
      }
    }
    throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
  }
  book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
  for (const groupIndex of confirmedRetryGroups) {
    sentGroups.delete(groupIndex);
    ambiguousGroups.add(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    book.telegramChapterAudioInFlightGroup = groupIndex;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist failed confirmed retry checkpoint", persistError);
      }
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint confirmed audio retry");
    }
  }
  let blockedByOldAmbiguity = false;
  let failedGroup: number | undefined;
  for (const [groupIndex, batch] of batches.entries()) {
    if (
      sentGroups.has(groupIndex) &&
      !ambiguousGroups.has(groupIndex) &&
      !confirmedRetryGroups.has(groupIndex) &&
      interruptedGroup !== groupIndex
    ) continue;
    if (ambiguousGroups.has(groupIndex) && !confirmedRetryGroups.has(groupIndex) && groupIndex !== interruptedGroup) {
      blockedByOldAmbiguity = true;
      continue;
    }
    if (confirmedRetryGroups.has(groupIndex) && interruptedGroup !== groupIndex) ambiguousGroups.add(groupIndex);
    let items = mediaGroups.get(groupIndex);
    if (!items) {
      book.telegramChapterAudioInFlightGroup = groupIndex;
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (error) {
        if (interruptedGroup === undefined && !interruptedRetryConfirmed && !interruptedWasAmbiguous && !confirmedRetryGroups.has(groupIndex)) {
          delete book.telegramChapterAudioInFlightGroup;
          saveBook(book);
          throw new BookMergeError("failed", error instanceof Error ? error.message : "Could not checkpoint audio group");
        }
        throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint audio group");
      }
      try {
        items = await buildMediaGroup(book, batch, records, groupIndex);
      } catch (error) {
        const preserveAmbiguity = interruptedRetryConfirmed || interruptedWasAmbiguous || confirmedRetryGroups.has(groupIndex) || ambiguousGroups.has(groupIndex);
        if (!preserveAmbiguity && error instanceof BookMergeError && error.kind === "invalid") {
          delete book.telegramChapterAudioInFlightGroup;
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (persistError) {
            book.telegramChapterAudioInFlightGroup = groupIndex;
            ambiguousGroups.add(groupIndex);
            book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
            saveBook(book);
            logger.error("[BookMerge] Could not persist pre-send media failure checkpoint", persistError);
            throw new BookMergeError("ambiguous", persistError instanceof Error ? persistError.message : "Could not checkpoint unavailable media");
          }
          throw new BookMergeError("failed", error.message);
        }
        ambiguousGroups.add(groupIndex);
        book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (persistError) {
          logger.error("[BookMerge] Could not persist manual recovery block for unavailable media", persistError);
        }
        throw error;
      }
      mediaGroups.set(groupIndex, items);
    }
    if (!interruptedRetryConfirmed && !confirmedRetryGroups.has(groupIndex)) ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioAmbiguousGroups = ambiguousGroups.size > 0 ? [...ambiguousGroups].sort((left, right) => left - right) : undefined;
    const sendGroup = async (): Promise<void> => {
      if (items.length === 1) {
        const chapter = batch[0];
        const item = items[0];
        if (!chapter || !item) throw new BookMergeError("invalid", "Single chapter audio is missing");
        await api.sendAudio(book.chatId, item.media, {
          message_thread_id: book.threadId,
          title: truncateCodePoints(chapter.title, 64),
          performer: truncateCodePoints(book.title, 64),
          caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }),
        });
      } else {
        await api.sendMediaGroup(book.chatId, items, { message_thread_id: book.threadId });
      }
    };
    try {
      await sendGroup();
    } catch (error) {
      if (isDefiniteTelegramRejection(error)) {
        const explicitRetry = confirmedRetryGroups.has(groupIndex);
        if (explicitRetry) {
          book.telegramChapterAudioInFlightGroup = groupIndex;
          ambiguousGroups.add(groupIndex);
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (persistError) {
            logger.error("[BookMerge] Could not persist rejected confirmed retry marker", persistError);
            throw new BookMergeError("ambiguous", persistError instanceof Error ? persistError.message : "Could not checkpoint rejected audio retry");
          }
          failedGroup = groupIndex;
          break;
        } else {
          delete book.telegramChapterAudioInFlightGroup;
          ambiguousGroups.delete(groupIndex);
        }
        book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
        book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (persistError) {
          book.telegramChapterAudioInFlightGroup = groupIndex;
          ambiguousGroups.add(groupIndex);
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          saveBook(book);
          logger.error("[BookMerge] Could not persist rejected audio recovery checkpoint", persistError);
          throw new BookMergeError("ambiguous", persistError instanceof Error ? persistError.message : "Could not checkpoint rejected audio group");
        }
        failedGroup = groupIndex;
        break;
      }
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist ambiguous audio group", persistError);
      }
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Some Telegram delivery outcomes are unknown");
    }
    sentGroups.add(groupIndex);
    ambiguousGroups.delete(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    book.telegramChapterAudioAmbiguousGroups =
      ambiguousGroups.size > 0 ? [...ambiguousGroups].sort((left, right) => left - right) : undefined;
    delete book.telegramChapterAudioInFlightGroup;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      // The pre-request in-flight checkpoint remains durable; recovery treats it as ambiguous.
      sentGroups.delete(groupIndex);
      ambiguousGroups.add(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.telegramChapterAudioInFlightGroup = groupIndex;
      book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (persistError) {
        logger.error("[BookMerge] Could not persist ambiguous sent audio checkpoint", persistError);
        if (confirmedRetryGroups.has(groupIndex)) {
          book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
          book.telegramChapterAudioInFlightGroup = groupIndex;
          book.telegramChapterAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
          saveBook(book);
          try {
            flushBookProgressState(true);
          } catch (retryPersistError) {
            logger.error("[BookMerge] Could not persist fail-closed confirmed retry state", retryPersistError);
          }
        }
      }
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Could not checkpoint sent audio group");
    }
  }
  if (ambiguousGroups.size === 0) book.telegramChapterAudioAmbiguousGroups = [];
  if (failedGroup !== undefined) {
    throw new BookMergeError("failed", "Telegram rejected audio group");
  }
  if (ambiguousGroups.size > 0 || book.telegramChapterAudioInFlightGroup !== undefined || blockedByOldAmbiguity) {
    throw new BookMergeError("ambiguous", "Some Telegram delivery outcomes are unknown");
  }
  return { complete: true };
}

export interface AlbumSendRecord {
  readonly group: number;
  readonly chapters: readonly number[];
  readonly messageId?: number;
  readonly messageIds?: readonly number[];
  readonly mediaGroupId?: string;
}

function albumSendJournalPath(bookId: string): string {
  return path.join(getBookDataDir(bookId), "album-sends.json");
}

async function readAlbumSendJournal(bookId: string): Promise<AlbumSendRecord[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(albumSendJournalPath(bookId), "utf8")) as { sends?: AlbumSendRecord[] };
    return parsed.sends ?? [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const handle = await fs.open(tmpPath, "w");
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmpPath, filePath);
}

async function appendAlbumSendJournal(bookId: string, record: AlbumSendRecord): Promise<void> {
  const sends = [...await readAlbumSendJournal(bookId), record];
  await writeFileAtomic(albumSendJournalPath(bookId), JSON.stringify({ bookId, sends }, null, 2));
}

async function recordSentAlbumGroup(bookId: string, record: AlbumSendRecord): Promise<void> {
  try {
    await appendAlbumSendJournal(bookId, record);
  } catch (error) {
    await fs.appendFile(path.join(getBookDataDir(bookId), "album-sends-recovery.log"), `${JSON.stringify(record)}\n`, "utf8");
    throw error;
  }
}

export async function backfillCompletedBookAlbums(
  api: Context["api"],
  book: StoredBookState,
  options: { readonly group?: number } = {},
): Promise<{ readonly complete: boolean; readonly chapterGroups: readonly (readonly number[])[] }> {
  if (!book.chapters.length || book.chapters.some((chapter, index) => chapter.index !== index || chapter.status !== "done")) {
    throw new BookMergeError("invalid", "Backfill requires every book chapter to be complete and ordered");
  }
  const batches = buildAlbumBatches(book.chapters);
  if (batches.some((batch) => batch.length < 2)) throw new BookMergeError("invalid", "Backfill cannot publish a single chapter as an album");
  const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
  if ([...sentGroups].some((groupIndex) => groupIndex < 0 || groupIndex >= batches.length)) {
    throw new BookMergeError("invalid", "Backfill contains an invalid sent album group checkpoint");
  }
  if (options.group !== undefined && (options.group < 0 || options.group >= batches.length)) {
    throw new BookMergeError("invalid", "Backfill group index is out of range");
  }
  const journaledGroups = new Set((await readAlbumSendJournal(book.id)).map((send) => send.group));
  const records = new Map((book.telegramChapterAudio ?? []).map((record) => [record.chapterIndex, record]));
  const chapterGroups = batches.map((batch) => batch.map(({ index }) => index));
  for (const [groupIndex, batch] of batches.entries()) {
    if (options.group !== undefined && groupIndex !== options.group) continue;
    if (journaledGroups.has(groupIndex) && !sentGroups.has(groupIndex)) {
      sentGroups.add(groupIndex);
      book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      updateBookState(book);
    }
    if (sentGroups.has(groupIndex)) continue;
    if (book.telegramChapterAudioAmbiguousGroups?.includes(groupIndex) || book.telegramChapterAudioInFlightGroup === groupIndex) {
      throw new BookMergeError("ambiguous", `Album group ${groupIndex + 1} has an unresolved delivery outcome`);
    }
    book.telegramChapterAudioInFlightGroup = groupIndex;
    updateBookState(book);
    let sent: readonly { message_id: number; media_group_id?: string }[] = [];
    try {
      const items = await Promise.all(batch.map(async (chapter, position) => {
        const media = await getChapterAlbumMedia(book, chapter, records.get(chapter.index));
        return InputMediaBuilder.audio(media, {
          title: truncateCodePoints(chapter.title, 64),
          performer: truncateCodePoints(book.title, 64),
          ...(position === 0 ? { caption: t("book.album_caption", { title: book.title, part: groupIndex + 1 }) } : {}),
        });
      }));
      sent = await api.sendMediaGroup(book.chatId, items, { message_thread_id: book.threadId });
    } catch (error) {
      if (isDefiniteTelegramRejection(error)) {
        delete book.telegramChapterAudioInFlightGroup;
        updateBookState(book);
        throw new BookMergeError("failed", error instanceof Error ? error.message : "Telegram rejected audio group");
      }
      book.telegramChapterAudioAmbiguousGroups = [...new Set([...(book.telegramChapterAudioAmbiguousGroups ?? []), groupIndex])];
      updateBookState(book);
      throw new BookMergeError("ambiguous", error instanceof Error ? error.message : "Album delivery outcome is unknown");
    }
    sentGroups.add(groupIndex);
    book.telegramChapterAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    delete book.telegramChapterAudioInFlightGroup;
    updateBookState(book);
    await recordSentAlbumGroup(book.id, {
      group: groupIndex,
      chapters: batch.map(({ index }) => index),
      messageId: sent[0]?.message_id,
      messageIds: sent.map((message) => message.message_id),
      mediaGroupId: sent[0]?.media_group_id,
    });
  }
  return { complete: true, chapterGroups };
}

export async function clearRejectedBackfillGroup(book: StoredBookState, groupIndex: number): Promise<{ ambiguous: boolean; inFlight: boolean }> {
  if ((await readAlbumSendJournal(book.id)).some((send) => send.group === groupIndex)) {
    throw new BookMergeError("invalid", `Album group ${groupIndex + 1} has journal entries and cannot be cleared`);
  }
  const ambiguous = book.telegramChapterAudioAmbiguousGroups?.includes(groupIndex) ?? false;
  const inFlight = book.telegramChapterAudioInFlightGroup === groupIndex;
  book.telegramChapterAudioAmbiguousGroups = (book.telegramChapterAudioAmbiguousGroups ?? []).filter((index) => index !== groupIndex);
  if (inFlight) delete book.telegramChapterAudioInFlightGroup;
  updateBookState(book);
  return { ambiguous, inFlight };
}

export async function resolveFinalAlbumGroup(
  book: StoredBookState,
  request: { group: number; outcome: "sent" | "not-sent"; confirm: boolean },
): Promise<{ written: boolean }> {
  if (book.finalAlbumUnknownGroup !== request.group) {
    throw new BookMergeError("invalid", `Album group ${request.group + 1} is not the unresolved final album group`);
  }
  if (!request.confirm) return { written: false };
  if (request.outcome === "sent") {
    book.finalAlbumSentGroups = [...new Set([...(book.finalAlbumSentGroups ?? []), request.group])].sort((left, right) => left - right);
    delete book.finalAlbumUnknownGroup;
    book.finalAlbumPhase = "publishing_final_album";
  } else {
    book.finalAlbumRejectedGroup = request.group;
    delete book.finalAlbumUnknownGroup;
    book.finalAlbumPhase = "album_group_rejected";
  }
  updateBookState(book);
  return { written: true };
}

/** Operator-verified delivery: records album groups already present in Telegram; sends nothing. */
export function markFinalAlbumGroupsDelivered(
  book: StoredBookState,
  request: { groups: readonly number[]; confirm: boolean },
): { written: boolean; complete: boolean; groups: { group: number; chapters: number[] }[] } {
  if (book.finalAlbumPhase !== "album_needs_operator_check") {
    throw new BookMergeError("invalid", "Book album is not waiting for an operator check");
  }
  const batches = buildAlbumBatches(book.chapters);
  const requested = [...new Set(request.groups)].sort((left, right) => left - right);
  const outOfRange = requested.filter((group) => group < 0 || group >= batches.length || group === book.finalAlbumRejectedGroup);
  if (requested.length === 0 || outOfRange.length > 0) {
    throw new BookMergeError("invalid", `Album groups not valid for this book: ${outOfRange.join(",")}`);
  }
  for (const pending of [book.finalAlbumUnknownGroup, book.finalAlbumSendingGroup]) {
    if (pending !== undefined && !requested.includes(pending)) {
      throw new BookMergeError("invalid", `Album group ${pending} is unresolved and must be listed`);
    }
  }
  const sent = [...new Set([...(book.finalAlbumSentGroups ?? []), ...requested])].sort((left, right) => left - right);
  const complete = sent.length === batches.length;
  const groups = requested.map((group) => ({ group, chapters: (batches[group] ?? []).map((chapter) => chapter.index) }));
  if (!request.confirm) return { written: false, complete, groups };
  book.finalAlbumSentGroups = sent;
  delete book.finalAlbumUnknownGroup;
  delete book.finalAlbumSendingGroup;
  delete book.finalAlbumSendingAttempt;
  book.finalAlbumPhase = complete ? "completed" : "album_not_sent";
  if (complete) {
    book.finalAlbumComplete = true;
    book.status = "done";
  }
  updateBookState(book);
  return { written: true, complete, groups };
}

function isDefiniteTelegramRejection(error: unknown): boolean {
  return error instanceof GrammyError;
}
