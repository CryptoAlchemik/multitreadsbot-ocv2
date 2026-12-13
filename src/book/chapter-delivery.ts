import fs from "node:fs/promises";
import path from "node:path";
import { GrammyError, InputFile, type Context } from "grammy";
import { buildAlbumBatches } from "./final-album.js";
import { BOOK_AUDIO_SAMPLE_RATE, type BookChapterProgress, type TranslatedChapterState, translatorProviderOf } from "./types.js";
import { flushBookProgressState, getBookDataDir, saveBook, type StoredBookState } from "./progress.js";
import { splitIntoSubchunks } from "./chunk.js";
import { synthesizeSubChunk } from "./synthesize.js";
import { BookSynthesisError } from "./synth-validate.js";
import { concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import {
  assertChapterDuration,
  discardChapterAudio,
  discardChapterSubChunkWavs,
  fullChapterOggPath,
  isValidOggAudio,
  pcmDurationSec,
  translatedFullChapterOggPath,
  reconcileChapterCache,
  reconcileTranslatedChapterCache,
  subChunkWavPath,
  translatedSubChunkWavPath,
  validateSubChunkWav,
  writeSubChunkWav,
} from "./chapter-audio.js";
import { createStatusReporter, sendFullChapter, sendPart, sendSavedFullChapter, sendTranslatedAlbumGroup } from "./chapter-send.js";
import { formatChapterAudioFileName, normalizeTitle, sendAudioFileWithRetry, truncateCodePoints } from "./text-utils.js";
import { t } from "../i18n/index.js";
import { formatBookProgressLabel } from "./progress-label.js";
import { sanitizeMarkdownForTts } from "../bot/utils/tts-markdown-sanitizer.js";
import { BOOK_TRANSLATION_LANGUAGE, currentTranslatorModel, translationSourceHash, translatedChapterCacheIdentity, translatedSubChunks } from "./translation.js";

const PART_SILENCE_MS = 400;

export interface ChapterDeliveryOptions {
  readonly chapterIndex: number;
  readonly text: string;
  readonly signal: AbortSignal;
}

export interface TranslatedChapterDeliveryOptions {
  readonly chapterIndex: number;
  readonly text: string;
  readonly signal: AbortSignal;
  readonly confirmedRetry?: boolean;
}

interface ChapterContext {
  readonly book: StoredBookState;
  readonly bookDir: string;
  readonly chapterIndex: number;
}

interface SubChunkTarget {
  readonly index: number;
  readonly text: string;
}

/**
 * Synthesizes one chapter sub-chunk by sub-chunk. Reconciles existing cached WAVs upfront,
 * resumes synthesis at the first missing/invalid chunk, verifies all subchunks prior to merging,
 * and delivers the chapter parts and full audio according to settings.
 */
export async function deliverChapter(
  api: Context["api"],
  book: StoredBookState,
  options: ChapterDeliveryOptions,
): Promise<void> {
  const { chapterIndex, text, signal } = options;

  const chapter = book.chapters[chapterIndex];
  if (!chapter) {
    throw new BookSynthesisError(`Chapter ${chapterIndex} not found in book`, "INVALID_AUDIO");
  }
  const chapterTitle = normalizeTitle(chapter.title);
  const spokenText = book.format === "markdown" ? sanitizeMarkdownForTts(text) : text;
  const subChunks = splitIntoSubchunks(spokenText.trim());
  if (subChunks.length === 0) {
    throw new BookSynthesisError("No subchunks produced from text", "INVALID_AUDIO");
  }

  const bookDir = getBookDataDir(book.id);
  const progress = resolveProgress(book, chapterIndex, subChunks.length);

  // Heal legacy in-flight books where intermediate parts were sent but the flag was undefined
  if (book.sendIntermediateParts === undefined && progress.sentParts > 0) {
    book.sendIntermediateParts = true;
    saveBook(book);
  }

  const { cachedWavs, firstMissingIndex } = await reconcileChapterCache(
    bookDir,
    chapterIndex,
    subChunks,
  );

  // Sent parts must not exceed the total subchunk count
  if (progress.sentParts > subChunks.length) {
    progress.sentParts = subChunks.length;
    saveBook(book);
  }

  // Deliver any unsent valid cached parts if intermediate sending is active
  if (book.sendIntermediateParts) {
    for (let j = progress.sentParts; j < cachedWavs.length; j++) {
      const cachedWav = cachedWavs[j];
      if (cachedWav) {
        await sendPart(api, book, chapterIndex, chapterTitle, j, subChunks.length, cachedWav);
        progress.sentParts = j + 1;
        saveBook(book);
      }
    }
  }

  const status = createStatusReporter(api, book);
  const wavs: Buffer[] = [...cachedWavs];

  try {
    const chapterCtx: ChapterContext = { book, bookDir, chapterIndex };
    for (let i = firstMissingIndex; i < subChunks.length; i++) {
      if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");

      const subChunkText = subChunks[i] ?? "";
      const wav = await synthesizeAndSave(chapterCtx, { index: i, text: subChunkText }, signal);
      wavs.push(wav);

      if (book.sendIntermediateParts && i >= progress.sentParts) {
        await sendPart(api, book, chapterIndex, chapterTitle, i, subChunks.length, wav);
        progress.sentParts = i + 1;
        saveBook(book);
      }

      await status.update(
        formatBookProgressLabel({
          current: chapterIndex + 1,
          total: book.chapters.length,
          title: chapter.title,
          done: i + 1,
          subChunks: subChunks.length,
        }),
      );
    }

    // Pre-merge integrity validation: verify every single subchunk is present and valid
    if (wavs.length !== subChunks.length) {
      throw new BookSynthesisError(
        `Incomplete subchunks for chapter ${chapterIndex}: got ${wavs.length}, expected ${subChunks.length}`,
        "INVALID_AUDIO",
      );
    }
    for (let i = 0; i < subChunks.length; i++) {
      const w = wavs[i];
      const txt = subChunks[i];
      if (!w || !txt) {
        throw new BookSynthesisError(
          `Missing subchunk ${i} for chapter ${chapterIndex}`,
          "INVALID_AUDIO",
        );
      }
      validateSubChunkWav(w, txt);
    }

    const pcm = concatWavToPcm(wavs, PART_SILENCE_MS);
    assertChapterDuration(pcmDurationSec(pcm), spokenText);

    const fullOggPath = fullChapterOggPath(bookDir, chapterIndex);
    const saved = await readValidFullOgg(fullOggPath);
    if (saved) {
      if (!progress.fullSent) {
        await sendSavedFullChapter(api, book, chapterIndex, chapterTitle, saved, pcmDurationSec(pcm));
        progress.fullSent = true;
        saveBook(book);
      }
    } else {
      await sendFullChapter(api, book, chapterIndex, chapterTitle, pcm, fullOggPath);
      progress.fullSent = true;
      saveBook(book);
    }
  } catch (err) {
    // Only wipe WAVs if the overall merged audio is truncated; valid individual pieces stay
    if (err instanceof BookSynthesisError && err.code === "TRUNCATED") {
      await discardChapterAudio(bookDir);
    }
    throw err;
  } finally {
    await status.clear();
  }

  await discardChapterSubChunkWavs(bookDir, chapterIndex);
  if (book.finalAlbumComplete) await discardChapterAudio(bookDir);
  delete book.chapterProgress;
  saveBook(book);
}


async function readValidFullOgg(fullOggPath: string): Promise<Buffer | null> {
  try {
    const ogg = await fs.readFile(fullOggPath);
    return await isValidOggAudio(ogg) ? ogg : null;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** Keeps progress only for the same chapter and split; otherwise starts over. */
function resolveProgress(
  book: StoredBookState,
  chapterIndex: number,
  subChunkCount: number,
): BookChapterProgress {
  const existing = book.chapterProgress;
  if (existing && existing.chapterIndex === chapterIndex && existing.subChunkCount === subChunkCount) {
    return existing;
  }
  const fresh: BookChapterProgress = { chapterIndex, subChunkCount, sentParts: 0, fullSent: false };
  book.chapterProgress = fresh;
  return fresh;
}

async function synthesizeAndSave(
  ctx: ChapterContext,
  target: SubChunkTarget,
  signal: AbortSignal,
): Promise<Buffer> {
  const result = await synthesizeSubChunk(target.text, {
    model: ctx.book.voice?.model ?? "gemini-3.8-flash-tts",
    voice: ctx.book.voice?.voice ?? "Kore",
    signal,
    keyId: ctx.book.geminiKeyId,
  });
  const wavPath = subChunkWavPath(ctx.bookDir, ctx.chapterIndex, target.index);
  await writeSubChunkWav(wavPath, result.wav);
  return result.wav;
}

export async function deliverTranslatedChapter(
  api: Context["api"],
  book: StoredBookState,
  options: TranslatedChapterDeliveryOptions,
): Promise<void> {
  const { chapterIndex, text, signal } = options;
  const chapter = book.chapters[chapterIndex];
  if (!chapter) throw new BookSynthesisError(`Chapter ${chapterIndex} not found in book`, "INVALID_AUDIO");
  const translator = book.translatorModel ?? currentTranslatorModel(`${book.chatId}:${book.threadId}`);
  book.translatorModel = translator;
  const provider = translatorProviderOf(book);
  const sourceHash = translationSourceHash(text);
  const existing = book.translatedChapters?.[chapter.index];
  const current = existing?.language === BOOK_TRANSLATION_LANGUAGE && existing.sourceHash === sourceHash &&
    existing.model.providerID === translator.providerID && existing.model.modelID === translator.modelID &&
    translatorProviderOf(existing) === provider
    ? existing
    : undefined;
  const sourceChunks = splitIntoSubchunks(text.trim());
  if (!sourceChunks.length) throw new BookSynthesisError("No subchunks produced from text", "INVALID_AUDIO");
  if (current?.retryConfirmationRequired || current?.state === "delivery_ambiguous") {
    const confirmedRetry = options.confirmedRetry === true;
    if (!confirmedRetry) {
      throw new BookSynthesisError("Translated delivery retry requires explicit confirmation", "TELEGRAM_SEND");
    }
    const cleared = { ...current, state: "complete" as const, inFlightGroup: undefined, ambiguousGroups: [], retryConfirmationRequired: false };
    book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: cleared };
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: current };
      saveBook(book);
      throw new BookSynthesisError("Translated delivery retry confirmation could not be persisted", "TELEGRAM_SEND", undefined, error);
    }
  }
  let state: TranslatedChapterState = {
    language: BOOK_TRANSLATION_LANGUAGE,
    model: translator,
    translatorProvider: provider,
    sourceHash,
    translatedText: current?.translatedText ?? "",
    state: "running",
    completedSubChunks: current?.completedSubChunks ?? [],
    translatedSubChunks: current?.translatedSubChunks ?? {},
    translatedSubChunkIdentities: current?.translatedSubChunkIdentities ?? {},
  };
  book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: state };
  saveBook(book);

  const translation = await translatedSubChunks(sourceChunks, translator, `${book.chatId}:${book.threadId}`, {
    cached: state.translatedSubChunks,
    cacheIdentities: state.translatedSubChunkIdentities,
    provider,
    onTranslated: (index, translatedText, identity) => {
      const translatedSubChunks = { ...(state.translatedSubChunks ?? {}), [index]: translatedText };
      const translatedSubChunkIdentities = { ...(state.translatedSubChunkIdentities ?? {}), [index]: identity };
      state = {
        ...state,
        translatedText: sourceChunks.map((_chunk, chunkIndex) => translatedSubChunks[chunkIndex] ?? "").filter(Boolean).join("\n\n"),
        translatedSubChunks,
        translatedSubChunkIdentities,
      };
      book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: state };
      saveBook(book);
    },
  });
  state = { ...state, translatedText: translation.texts.join("\n\n"), translatedSubChunks: translation.translated, translatedSubChunkIdentities: translation.identities };
  state = {
    ...state,
    synthesisCacheIdentity: translatedChapterCacheIdentity(
      text,
      translation.texts.join("\n\n"),
      translator,
      book.voice?.model ?? "gemini-3.8-flash-tts",
      book.voice?.voice ?? "Kore",
      provider,
    ),
  };
  book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: state };
  saveBook(book);

  const translatedChunks = [...translation.texts];
  const bookDir = getBookDataDir(book.id);
  const synthesisIdentity = state.synthesisCacheIdentity ?? translatedChapterCacheIdentity(
    text,
    translation.texts.join("\n\n"),
    translator,
    book.voice?.model ?? "gemini-3.8-flash-tts",
    book.voice?.voice ?? "Kore",
    provider,
  );
  const { cachedWavs, firstMissingIndex } = await reconcileTranslatedChapterCache(bookDir, chapter.index, translatedChunks, synthesisIdentity);
  const wavs: Buffer[] = [...cachedWavs];
  for (let index = firstMissingIndex; index < translatedChunks.length; index++) {
    if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");
    const translatedText = translatedChunks[index];
    if (!translatedText) throw new BookSynthesisError("Translated subchunk missing", "INVALID_AUDIO");
    const result = await synthesizeSubChunk(translatedText, {
      model: book.voice?.model ?? "gemini-3.8-flash-tts",
      voice: book.voice?.voice ?? "Kore",
      signal,
      keyId: book.geminiKeyId,
    });
    await writeSubChunkWav(translatedSubChunkWavPath(bookDir, chapter.index, index, synthesisIdentity), result.wav);
    wavs.push(result.wav);
    book.translatedChapters = {
      ...(book.translatedChapters ?? {}),
      [chapter.index]: { ...state, completedSubChunks: [...new Set([...state.completedSubChunks, index])] },
    };
    saveBook(book);
  }
  if (wavs.length !== translatedChunks.length) throw new BookSynthesisError("Translated audio is incomplete", "INVALID_AUDIO");
  for (const [index, wav] of wavs.entries()) {
    const translatedText = translatedChunks[index];
    if (!wav || !translatedText) throw new BookSynthesisError("Translated subchunk missing", "INVALID_AUDIO");
    validateSubChunkWav(wav, translatedText);
  }
  const pcm = concatWavToPcm(wavs, PART_SILENCE_MS);
  assertChapterDuration(pcmDurationSec(pcm), state.translatedText);
  const fullOggPath = translatedFullChapterOggPath(bookDir, chapter.index, synthesisIdentity);
  const ogg = await encodePcmToOgg(pcm, BOOK_AUDIO_SAMPLE_RATE);
  if (!(await isValidOggAudio(ogg))) throw new BookSynthesisError("Encoded translated chapter OGG is invalid", "INVALID_AUDIO");
  await fs.mkdir(path.dirname(fullOggPath), { recursive: true });
  await fs.writeFile(fullOggPath, ogg);
  book.translatedChapters = {
    ...(book.translatedChapters ?? {}),
    [chapter.index]: { ...state, state: "complete", audioPath: fullOggPath, durationSec: pcmDurationSec(pcm), completedSubChunks: translatedChunks.map((_chunk, index) => index) },
  };
  saveBook(book);
}

export async function deliverTranslatedChapterAudio(
  api: Context["api"],
  book: StoredBookState,
  options: TranslatedChapterDeliveryOptions,
): Promise<void> {
  const { chapterIndex, text, signal } = options;
  const chapter = book.chapters[chapterIndex];
  if (!chapter) throw new BookSynthesisError(`Chapter ${chapterIndex} not found in book`, "INVALID_AUDIO");
  const record = book.translatedChapters?.[chapter.index];
  const currentTranslator = book.translatorModel ?? currentTranslatorModel(`${book.chatId}:${book.threadId}`);
  const translatedText = record?.translatedText ?? "";
  const provider = translatorProviderOf(book);
  const expectedSynthesisIdentity = translatedChapterCacheIdentity(
    text,
    translatedText,
    currentTranslator,
    book.voice?.model ?? "gemini-3.8-flash-tts",
    book.voice?.voice ?? "Kore",
    provider,
  );
  const validRecord = record && translatedText && record.language === BOOK_TRANSLATION_LANGUAGE && record.sourceHash === translationSourceHash(text) &&
    record.model.providerID === currentTranslator.providerID && record.model.modelID === currentTranslator.modelID &&
    translatorProviderOf(record) === provider &&
    record.synthesisCacheIdentity === expectedSynthesisIdentity && record.state === "complete" && Boolean(record.audioPath);
  if (!validRecord || record?.retryConfirmationRequired) {
    await deliverTranslatedChapter(api, book, options);
  }
  const completed = book.translatedChapters?.[chapter.index];
  if (!completed?.audioPath) throw new BookSynthesisError("Translated chapter audio is not ready", "INVALID_AUDIO");
  if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");
  if (!(await isValidOggAudio(await fs.readFile(completed.audioPath)))) throw new BookSynthesisError("Saved translated chapter OGG is invalid", "INVALID_AUDIO");
  const previous = new Set(completed.sentGroups ?? []);
  const uncertain = new Set([...(completed.ambiguousGroups ?? []), ...(completed.inFlightGroup === undefined ? [] : [completed.inFlightGroup])]);
  const groupIndex = chapter.index;
  if (previous.has(groupIndex) && !uncertain.has(groupIndex)) return;
  if (uncertain.has(groupIndex) && completed.retryConfirmationRequired && !options.confirmedRetry) throw new BookSynthesisError("Translated audio delivery is ambiguous; explicit retry confirmation required", "TELEGRAM_SEND");
  const latest = book.translatedChapters?.[chapter.index];
  if (!latest) throw new BookSynthesisError("Translated chapter state is missing", "INVALID_AUDIO");
  const previousState = latest;
  book.translatedChapters = {
    ...(book.translatedChapters ?? {}),
    [chapter.index]: { ...latest, inFlightGroup: groupIndex },
  };
  saveBook(book);
  try {
    flushBookProgressState(true);
  } catch (error) {
    book.translatedChapters = {
      ...(book.translatedChapters ?? {}),
      [chapter.index]: uncertain.has(groupIndex)
        ? { ...previousState, state: "delivery_ambiguous", inFlightGroup: groupIndex, ambiguousGroups: [...new Set([...(previousState.ambiguousGroups ?? []), groupIndex])], retryConfirmationRequired: true }
        : previousState,
    };
    saveBook(book);
    throw new BookSynthesisError("Translated retry could not persist its pre-send checkpoint", "TELEGRAM_SEND", undefined, error);
  }
  if (uncertain.has(groupIndex)) {
    const confirmedState = {
      ...previousState,
      inFlightGroup: groupIndex,
      ambiguousGroups: (previousState.ambiguousGroups ?? []).filter((group) => group !== groupIndex),
      retryConfirmationRequired: false,
    };
    book.translatedChapters = {
      ...(book.translatedChapters ?? {}),
      [chapter.index]: confirmedState,
    };
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: previousState };
      saveBook(book);
      throw new BookSynthesisError("Translated retry confirmation could not be persisted before send", "TELEGRAM_SEND", undefined, error);
    }
  }
  try {
    const audioBytes = await fs.readFile(completed.audioPath);
    await sendAudioFileWithRetry(api, book.chatId, new InputFile(audioBytes, formatChapterAudioFileName({
      chapterNumber: chapter.index + 1,
      chapterTitle: chapter.title,
      bookTitle: book.title,
    })), {
      message_thread_id: book.threadId,
      title: truncateCodePoints(`${chapter.title} (Russian)`, 64),
      performer: truncateCodePoints(book.title, 64),
      caption: t("book.translation.audio_caption", { chapter: chapter.title }),
      duration: Math.round(completed.durationSec ?? 0),
    });
    const deliveryState = book.translatedChapters?.[chapter.index];
    if (!deliveryState) throw new BookSynthesisError("Translated delivery state is missing", "INVALID_AUDIO");
    book.translatedChapters = {
      ...(book.translatedChapters ?? {}),
      [chapter.index]: { ...deliveryState, state: "complete", sentGroups: [...new Set([...(deliveryState.sentGroups ?? []), groupIndex])].sort((left, right) => left - right), ambiguousGroups: (deliveryState.ambiguousGroups ?? []).filter((group) => group !== groupIndex), inFlightGroup: undefined, retryConfirmationRequired: false },
    };
    saveBook(book);
    flushBookProgressState(true);
  } catch (error) {
    const definiteRejection = error instanceof GrammyError;
    const uncertainState = book.translatedChapters?.[chapter.index];
    if (uncertainState && !definiteRejection) book.translatedChapters = {
      ...(book.translatedChapters ?? {}),
      [chapter.index]: { ...uncertainState, state: "delivery_ambiguous", ambiguousGroups: [...new Set([...(uncertainState.ambiguousGroups ?? []), groupIndex])], inFlightGroup: groupIndex, retryConfirmationRequired: true },
    };
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (checkpointError) {
      throw new BookSynthesisError("Translated audio delivery outcome is uncertain; recovery state was not saved", "TELEGRAM_SEND", undefined, checkpointError);
    }
    if (definiteRejection && uncertainState) {
      const rejected = {
        ...uncertainState,
        state: "complete" as const,
        inFlightGroup: undefined,
        ambiguousGroups: (uncertainState.ambiguousGroups ?? []).filter((group) => group !== groupIndex),
        retryConfirmationRequired: false,
      };
      book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: rejected };
      saveBook(book);
      try {
        flushBookProgressState(true);
      } catch (checkpointError) {
        const retryRequired = {
          ...rejected,
          state: "delivery_ambiguous" as const,
          inFlightGroup: groupIndex,
          ambiguousGroups: [...new Set([...(rejected.ambiguousGroups ?? []), groupIndex])],
          retryConfirmationRequired: true,
        };
        book.translatedChapters = { ...(book.translatedChapters ?? {}), [chapter.index]: retryRequired };
        saveBook(book);
        try {
          flushBookProgressState(true);
        } catch (safetyCheckpointError) {
          throw new BookSynthesisError("Definite rejection recovery checkpoint failed; delivery remains ambiguous", "TELEGRAM_SEND", undefined, safetyCheckpointError);
        }
        throw new BookSynthesisError("Definite rejection could not be durably cleared; retry confirmation required", "TELEGRAM_SEND", undefined, checkpointError);
      }
      throw new BookSynthesisError("Translated audio was rejected by Telegram", "TELEGRAM_SEND", undefined, error);
    }
    throw new BookSynthesisError("Translated audio delivery failed or is uncertain", "TELEGRAM_SEND", undefined, error);
  }
}

export async function deliverTranslatedBookAlbum(
  api: Context["api"],
  book: StoredBookState,
  signal: AbortSignal,
): Promise<void> {
  const chapters = book.chapters.filter((chapter) => {
    const translated = book.translatedChapters?.[chapter.index];
    return translated?.state === "complete" && translated.audioPath !== undefined;
  });
  const batches = buildAlbumBatches(chapters);
  const sentGroups = new Set(book.translatedAudioSentGroups ?? []);
  const ambiguousGroups = new Set([...(book.translatedAudioAmbiguousGroups ?? []), ...(book.translatedAudioSafetyGroups ?? [])]);
  if (book.translatedAudioInFlightGroup !== undefined && book.translatedAudioRetryConfirmationRequired === undefined) {
    ambiguousGroups.add(book.translatedAudioInFlightGroup);
    book.translatedAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
    book.translatedAudioRetryConfirmationRequired = true;
    saveBook(book);
    try { flushBookProgressState(true); } catch (error) {
      throw new BookSynthesisError("Could not persist interrupted translated album state", "TELEGRAM_SEND", undefined, error);
    }
    throw new BookSynthesisError("Interrupted translated album requires explicit retry confirmation", "TELEGRAM_SEND");
  }
  const confirmedRetryGroup = book.translatedAudioRetryConfirmationRequired === false
    ? book.translatedAudioInFlightGroup
    : undefined;
  const unconfirmedSafetyGroups = (book.translatedAudioSafetyGroups ?? []).filter((group) => group !== confirmedRetryGroup);
  if (unconfirmedSafetyGroups.length > 0) {
    book.translatedAudioAmbiguousGroups = [...new Set([...(book.translatedAudioAmbiguousGroups ?? []), ...unconfirmedSafetyGroups])].sort((a, b) => a - b);
    book.translatedAudioRetryConfirmationRequired = true;
    throw new BookSynthesisError("Translated album delivery requires explicit retry confirmation", "TELEGRAM_SEND");
  }
  if (book.translatedAudioInFlightGroup !== undefined && confirmedRetryGroup === undefined) {
    ambiguousGroups.add(book.translatedAudioInFlightGroup);
    throw new BookSynthesisError("Translated album delivery requires explicit retry confirmation", "TELEGRAM_SEND");
  }
  for (const [groupIndex, batch] of batches.entries()) {
    if (sentGroups.has(groupIndex) && !ambiguousGroups.has(groupIndex)) continue;
    if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");
    const confirmed = ambiguousGroups.has(groupIndex) && confirmedRetryGroup === groupIndex;
    if (ambiguousGroups.has(groupIndex) && !confirmed) throw new BookSynthesisError("Translated album delivery requires explicit retry confirmation", "TELEGRAM_SEND");
    book.translatedAudioInFlightGroup = groupIndex;
    saveBook(book);
    try {
      flushBookProgressState(true);
    } catch (error) {
      throw new BookSynthesisError("Could not persist translated album pre-send checkpoint", "TELEGRAM_SEND", undefined, error);
    }
    try {
      await sendTranslatedAlbumGroup(api, book, batch.map((chapter) => chapter.index), groupIndex);
    } catch (error) {
      ambiguousGroups.add(groupIndex);
      book.translatedAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.translatedAudioRetryConfirmationRequired = true;
      saveBook(book);
      try { flushBookProgressState(true); } catch (checkpointError) {
        throw new BookSynthesisError("Translated album outcome uncertain and checkpoint failed", "TELEGRAM_SEND", undefined, checkpointError);
      }
      throw new BookSynthesisError("Translated album delivery is ambiguous", "TELEGRAM_SEND", undefined, error);
    }
    sentGroups.add(groupIndex);
    ambiguousGroups.delete(groupIndex);
    book.translatedAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
    book.translatedAudioAmbiguousGroups = ambiguousGroups.size ? [...ambiguousGroups].sort((left, right) => left - right) : undefined;
    delete book.translatedAudioInFlightGroup;
    book.translatedAudioSafetyGroups = (book.translatedAudioSafetyGroups ?? []).filter((group) => group !== groupIndex);
    book.translatedAudioRetryConfirmationRequired = false;
    saveBook(book);
    try { flushBookProgressState(true); } catch (error) {
      sentGroups.delete(groupIndex);
      ambiguousGroups.add(groupIndex);
      book.translatedAudioSentGroups = [...sentGroups].sort((left, right) => left - right);
      book.translatedAudioAmbiguousGroups = [...ambiguousGroups].sort((left, right) => left - right);
      book.translatedAudioInFlightGroup = groupIndex;
      book.translatedAudioSafetyGroups = [...new Set([...(book.translatedAudioSafetyGroups ?? []), groupIndex])].sort((a, b) => a - b);
      book.translatedAudioRetryConfirmationRequired = true;
      saveBook(book);
      throw new BookSynthesisError("Translated album accepted but its checkpoint failed", "TELEGRAM_SEND", undefined, error);
    }
  }
  book.translatedAlbumComplete = true;
  book.translatedAlbumPhase = "completed";
  saveBook(book);
  try {
    flushBookProgressState(true);
  } catch (error) {
    book.translatedAlbumComplete = false;
    book.translatedAlbumPhase = "translated_album_delivery_ambiguous";
    book.translatedAudioSafetyGroups = [...new Set([...(book.translatedAudioSafetyGroups ?? []), ...(book.translatedAudioSentGroups ?? [])])].sort((left, right) => left - right);
    saveBook(book);
    try { flushBookProgressState(true); } catch (safetyError) {
      throw new BookSynthesisError("Translated album completion and safety checkpoints failed; delivery requires explicit retry confirmation", "TELEGRAM_SEND", undefined, safetyError);
    }
    throw new BookSynthesisError("Translated album completion could not be persisted", "TELEGRAM_SEND", undefined, error);
  }
}
