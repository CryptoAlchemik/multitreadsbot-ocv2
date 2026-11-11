import { TtsProviderError } from "../tts/client.js";

export const TRUNCATION_RATIO = 0.75;
export const MIN_MEANINGFUL_CHARS_FOR_TRUNCATION = 150;
export const MIN_SHORT_AUDIO_DURATION_SEC = 0.2;

export type BookSynthesisErrorCode =
  | "TRUNCATED"
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "API_ERROR"
  | "INVALID_AUDIO"
  | "ABORTED"
  | "SIZE_EXCEEDED"
  | "TELEGRAM_SEND"
  | "ALBUM_CHECKPOINT"
  | "ALBUM_DELIVERY_FENCE"
  | "ALBUM_FENCE_CHECKPOINT"
  | "COMPLETION_CHECKPOINT"
  | "COMPLETED_CHECKPOINT"
  | "TOPIC_RENAME"
  | "DOWNLOAD_FAILED";

export class BookSynthesisError extends Error {
  constructor(
    message: string,
    readonly code: BookSynthesisErrorCode | string,
    readonly textRange?: { start?: number; end?: number; text?: string },
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "BookSynthesisError";
  }
}

export function resolveErrorCode(err: unknown): BookSynthesisErrorCode {
  if (err instanceof BookSynthesisError) return err.code as BookSynthesisErrorCode;
  if (err instanceof TtsProviderError && err.status === 429) return "RATE_LIMIT";
  if (err instanceof Error && /timed out/i.test(err.message)) return "TIMEOUT";
  return "API_ERROR";
}

export function countMeaningfulChars(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

export function checkAudioDuration(
  info: { durationSec: number },
  text: string,
  charsPerSec: number,
): void {
  const meaningful = countMeaningfulChars(text);
  if (meaningful >= MIN_MEANINGFUL_CHARS_FOR_TRUNCATION) {
    const minAcceptableSec = (meaningful / charsPerSec) * TRUNCATION_RATIO;
    if (info.durationSec < minAcceptableSec) {
      throw new BookSynthesisError(
        `Audio truncated: got ${info.durationSec.toFixed(1)}s, expected >= ${minAcceptableSec.toFixed(1)}s`,
        "TRUNCATED",
        { text },
      );
    }
  } else if (info.durationSec < MIN_SHORT_AUDIO_DURATION_SEC) {
    throw new BookSynthesisError(
      `Audio too short: got ${info.durationSec.toFixed(2)}s, expected >= ${MIN_SHORT_AUDIO_DURATION_SEC}s`,
      "INVALID_AUDIO",
      { text },
    );
  }
}

export function isAcceptableDuration(
  info: { durationSec: number },
  text: string,
  charsPerSec: number,
): boolean {
  const meaningful = countMeaningfulChars(text);
  if (meaningful >= MIN_MEANINGFUL_CHARS_FOR_TRUNCATION) {
    return info.durationSec >= (meaningful / charsPerSec) * TRUNCATION_RATIO;
  }
  return info.durationSec >= MIN_SHORT_AUDIO_DURATION_SEC;
}
