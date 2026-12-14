export type BookFormat = "epub" | "fb2" | "txt" | "pdf" | "markdown";

export interface BookChapter {
  index: number;
  title: string;
  text: string;
}

/** A table or chart cut out of the PDF narration, kept so a later step can ask a model to describe it. */
export interface FigureBlock {
  /** Short and stable ("f<page>-<index on page>"): fits a Telegram callback_data of 64 bytes. */
  id: string;
  /** 1-based PDF page. */
  page: number;
  kind: "figure" | "table" | "chart";
  /** The caption line, or an empty string when the block has none. */
  caption: string;
  text: string;
  /** The text just before and just after the block on the same page, joined by a blank line. */
  nearbyText: string;
  /** The book chapter that holds the page; null when no chapter text matches it. Set by the PDF parser. */
  chapterIndex?: number | null;
}

/**
 * When `hasToc` is false, `chapters` hold logical 20-30k-char chunks titled "Part N".
 */
export interface ParsedBook {
  format: BookFormat;
  title: string;
  author?: string;
  chapters: BookChapter[];
  hasToc: boolean;
  /** PDF only; unset when no figure or table was cut out. */
  figureBlocks?: FigureBlock[];
}

export interface VoiceChoice {
  provider: "gemini";
  model: string;
  voice: string;
}

export interface BookChunkProgress {
  chapterIndex: number;
  subChunkIndex: number;
}

/** Delivery progress of the chapter being synthesized; lets a resumed run skip sent parts. */
export interface BookChapterProgress {
  chapterIndex: number;
  subChunkCount: number;
  sentParts: number;
  fullSent: boolean;
}

export interface TelegramChapterAudio {
  readonly chapterIndex: number;
  readonly messageId: number;
  readonly fileId?: string;
}

export interface TelegramChapterAudioState {
  readonly complete: boolean;
  readonly messageId?: number;
  readonly fileId?: string;
}

export interface BookTranslatorModel {
  readonly providerID: string;
  readonly modelID: string;
}

/** "google" is the unofficial Google Translate web endpoint; absent means "model" so old books are unchanged. */
export type BookTranslatorProvider = "google" | "model";

export function translatorProviderOf(book: { readonly translatorProvider?: BookTranslatorProvider }): BookTranslatorProvider {
  return book.translatorProvider === "google" ? "google" : "model";
}

export interface TranslatedChapterState {
  readonly language: "ru";
  readonly model: BookTranslatorModel;
  /** Absent in records saved before the provider switch, which means "model". */
  readonly translatorProvider?: BookTranslatorProvider;
  readonly sourceHash: string;
  readonly synthesisCacheIdentity?: string;
  readonly translatedText: string;
  readonly state: "pending" | "running" | "failed" | "complete" | "delivery_ambiguous";
  readonly completedSubChunks: readonly number[];
  readonly translatedSubChunks?: Readonly<Record<number, string>>;
  readonly translatedSubChunkIdentities?: Readonly<Record<number, string>>;
  readonly audioPath?: string;
  readonly durationSec?: number;
  readonly sentGroups?: readonly number[];
  readonly ambiguousGroups?: readonly number[];
  readonly inFlightGroup?: number;
  readonly retryConfirmationRequired?: boolean;
}

export interface BookState {
  id: string;
  chatId: number;
  threadId: number;
  userId: number;
  title: string;
  format: BookFormat;
  sourcePath: string;
  voice: VoiceChoice | null;
  /** Opaque pool key ID chosen for this book; undefined means the primary key. */
  geminiKeyId?: string;
  chapters: Array<{
    index: number;
    title: string;
    charCount: number;
    status: "pending" | "running" | "done" | "failed" | "skipped";
  }>;
  nextChapterIndex: number;
  awaitingContinue: boolean;
  chapterProgress?: BookChapterProgress;
  finalAlbumSentGroups?: number[];
  /** Open send fence: the group whose sendMediaGroup/sendAudio may be in flight. Cleared once its outcome is recorded. */
  finalAlbumSendingGroup?: number;
  finalAlbumSendingAttempt?: string;
  /** Group Telegram definitively rejected (nothing from it was accepted). */
  finalAlbumRejectedGroup?: number;
  /** Group whose outcome is unknown or accepted-but-unsaved; only an operator may resolve it. */
  finalAlbumUnknownGroup?: number;
  /** "album_delivery_ambiguous" is legacy: startup migrates it to "album_needs_operator_check". */
  finalAlbumPhase?: "synthesizing" | "publishing_final_album" | "album_delivery_ambiguous" | "album_not_sent" | "album_group_rejected" | "album_needs_operator_check" | "manual_album_retry_requested" | "completion_notification_pending" | "completion_checkpoint_ambiguous" | "completed_checkpoint_ambiguous" | "completed";
  finalAlbumComplete?: boolean;
  telegramChapterAudio?: TelegramChapterAudio[];
  telegramChapterAudioState?: Record<number, TelegramChapterAudioState>;
  telegramChapterAudioSentGroups?: number[];
  telegramChapterAudioAmbiguousGroups?: number[];
  telegramChapterAudioInFlightGroup?: number;
  chapterAudioMessageIds?: Record<number, number>;
  sendIntermediateParts?: boolean;
  menuMessageId?: number;
  translationRetryPromptMessageIds?: Record<number, number>;
  translationAlbumRetryPromptMessageId?: number;
  translationRemainingPromptMessageId?: number;
  /** Default false for books saved before translation support. */
  translationEnabled?: boolean;
  translatorModel?: BookTranslatorModel;
  translatorProvider?: BookTranslatorProvider;
  translatedChapters?: Record<number, TranslatedChapterState>;
  translatedAudioSentGroups?: number[];
  translatedAudioSafetyGroups?: number[];
  translatedAudioAmbiguousGroups?: number[];
  translatedAudioInFlightGroup?: number;
  translatedAudioRetryConfirmationRequired?: boolean;
  translatedAlbumPhase?: "publishing_translated_album" | "translated_album_delivery_ambiguous" | "completion_notification_pending" | "completion_checkpoint_ambiguous" | "completed_checkpoint_ambiguous" | "completed";
  translatedAlbumComplete?: boolean;
  postVoicingTranslationEnabled?: boolean;
  updatedAt: number;
}

export interface SynthesizeOptions {
  model: string;
  voice: string;
  signal?: AbortSignal;
}

export const BOOK_CALLBACK_PREFIX = "book:";
export const BOOK_CHAPTER_TARGET_CHARS = 25_000;
export const BOOK_CHAPTER_MIN_CHARS = 20_000;
export const BOOK_CHAPTER_MAX_CHARS = 30_000;
export const BOOK_SUBCHUNK_TARGET_CHARS = 4_000;
export const BOOK_SUBCHUNK_MAX_CHARS = 5_000;
export const BOOK_SUBCHUNK_MIN_SPLIT_CHARS = 600;
export const BOOK_CHARS_PER_SECOND = 15;
export const BOOK_AUDIO_SAMPLE_RATE = 24_000;
