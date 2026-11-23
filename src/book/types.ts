export type BookFormat = "epub" | "fb2" | "txt" | "pdf" | "markdown";

export interface BookChapter {
  index: number;
  title: string;
  text: string;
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
  readonly fileId: string;
}

export interface TelegramChapterAudioState {
  readonly complete: boolean;
  readonly messageId?: number;
  readonly fileId?: string;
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
  finalAlbumPhase?: "synthesizing" | "publishing_final_album" | "album_delivery_ambiguous" | "manual_album_retry_requested" | "completion_notification_pending" | "completion_checkpoint_ambiguous" | "completed_checkpoint_ambiguous" | "completed";
  finalAlbumComplete?: boolean;
  telegramChapterAudio?: TelegramChapterAudio[];
  telegramChapterAudioState?: Record<number, TelegramChapterAudioState>;
  telegramChapterAudioSentGroups?: number[];
  telegramChapterAudioDeliveryAmbiguous?: boolean;
  sendIntermediateParts?: boolean;
  menuMessageId?: number;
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
