import { logger } from "../utils/logger.js";
import { GEMINI_TTS_MODELS } from "../tts/selection.js";
import { synthesizeGeminiSpeech, TtsProviderError } from "../tts/client.js";
import type { SynthesizeOptions } from "./types.js";
import { splitInHalf, splitIntoSubchunks } from "./chunk.js";
import { concatWavToPcm, encodePcmToOgg, parseWavInfo } from "./audio-join.js";
import {
  BookSynthesisError,
  type BookSynthesisErrorCode,
  checkAudioDuration,
  isAcceptableDuration,
  MIN_MEANINGFUL_CHARS_FOR_TRUNCATION,
  MIN_SHORT_AUDIO_DURATION_SEC,
  resolveErrorCode,
  TRUNCATION_RATIO,
} from "./synth-validate.js";

export {
  BookSynthesisError,
  type BookSynthesisErrorCode,
  MIN_MEANINGFUL_CHARS_FOR_TRUNCATION,
  MIN_SHORT_AUDIO_DURATION_SEC,
  TRUNCATION_RATIO,
};

export const DEFAULT_CHARS_PER_SECOND = 15;
export const FALLBACK_GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts";
const CHAPTER_REQUEST_TIMEOUT_MS = 300_000;
const MAX_TELEGRAM_AUDIO_BYTES = 50 * 1024 * 1024;

export interface ChapterAudio {
  data: Buffer;
  format: "ogg";
  durationSec: number;
  subChunks: number;
  retries: number;
  fallbackUsed: boolean;
}

export interface SynthesizeChapterOptions extends SynthesizeOptions {
  concurrency?: number;
  charsPerSecond?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

interface PieceResult {
  wavBuffers: Buffer[];
  retries: number;
  fallbackUsed: boolean;
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason ?? new Error("Aborted");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function synthesizePiece(
  text: string,
  options: SynthesizeChapterOptions,
): Promise<PieceResult> {
  const sleep = options.sleepFn ?? defaultSleep;
  let lastError: unknown = null;
  let retriesForPiece = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (options.signal?.aborted) {
      throw new BookSynthesisError("Synthesis aborted", "ABORTED", { text });
    }

    if (attempt > 0) {
      retriesForPiece++;
      let backoffMs = attempt === 1 ? 2000 : 5000;
      if (lastError instanceof TtsProviderError && lastError.status === 429 && lastError.retryAfterSec) {
        backoffMs = Math.max(backoffMs, lastError.retryAfterSec * 1000);
      }
      await sleep(backoffMs, options.signal);
    }

    try {
      const wav = await synthesizeGeminiSpeech(text, {
        model: options.model,
        voice: options.voice,
        timeoutMs: CHAPTER_REQUEST_TIMEOUT_MS,
        signal: options.signal,
      });

      if (!wav || wav.length === 0) {
        throw new BookSynthesisError("Empty audio response", "INVALID_AUDIO", { text });
      }

      const info = parseWavInfo(wav);
      if (info.sampleRate !== 24000 || info.channels !== 1 || info.bitsPerSample !== 16) {
        throw new BookSynthesisError(
          `Unexpected WAV format: rate=${info.sampleRate}, ch=${info.channels}, bits=${info.bitsPerSample}`,
          "INVALID_AUDIO",
          { text },
        );
      }

      const charsPerSec = options.charsPerSecond ?? DEFAULT_CHARS_PER_SECOND;
      checkAudioDuration(info, text, charsPerSec);

      return { wavBuffers: [wav], retries: retriesForPiece, fallbackUsed: false };
    } catch (err) {
      lastError = err;
      if (options.signal?.aborted) {
        throw new BookSynthesisError("Synthesis aborted", "ABORTED", { text }, err);
      }
      logger.warn(`[BookSynth] Attempt ${attempt + 1}/3 failed (${text.length} chars): ${String(err)}`);
    }
  }

  const halves = splitInHalf(text);
  if (halves !== null) {
    logger.info(`[BookSynth] Splitting failed chunk into [${halves[0].length}, ${halves[1].length}] chars`);
    const left = await synthesizePiece(halves[0], options);
    const right = await synthesizePiece(halves[1], options);
    return {
      wavBuffers: [...left.wavBuffers, ...right.wavBuffers],
      retries: retriesForPiece + left.retries + right.retries,
      fallbackUsed: left.fallbackUsed || right.fallbackUsed,
    };
  }

  if (GEMINI_TTS_MODELS.includes(FALLBACK_GEMINI_TTS_MODEL) && options.model !== FALLBACK_GEMINI_TTS_MODEL) {
    try {
      logger.info(`[BookSynth] Fallback retry with ${FALLBACK_GEMINI_TTS_MODEL} (${text.length} chars)`);
      const fallbackWav = await synthesizeGeminiSpeech(text, {
        model: FALLBACK_GEMINI_TTS_MODEL,
        voice: options.voice,
        timeoutMs: CHAPTER_REQUEST_TIMEOUT_MS,
        signal: options.signal,
      });
      const info = parseWavInfo(fallbackWav);
      const charsPerSec = options.charsPerSecond ?? DEFAULT_CHARS_PER_SECOND;
      if (isAcceptableDuration(info, text, charsPerSec)) {
        return { wavBuffers: [fallbackWav], retries: retriesForPiece + 1, fallbackUsed: true };
      }
    } catch (fbErr) {
      lastError = fbErr;
    }
  }

  throw new BookSynthesisError(
    `Failed to synthesize chunk (${text.length} chars): ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    resolveErrorCode(lastError),
    { text },
    lastError,
  );
}

/**
 * Synthesizes a full chapter text into a single Opus OGG audio file with retry ladder and validation.
 */
export async function synthesizeChapterAudio(
  text: string,
  options: SynthesizeChapterOptions,
  hooks?: { onProgress?: (done: number, total: number) => void },
): Promise<ChapterAudio> {
  if (options.signal?.aborted) {
    throw new BookSynthesisError("Synthesis aborted", "ABORTED");
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new BookSynthesisError("Empty chapter text", "INVALID_AUDIO");
  }

  const subchunks = splitIntoSubchunks(trimmed);
  if (subchunks.length === 0) {
    throw new BookSynthesisError("No subchunks produced from text", "INVALID_AUDIO");
  }

  const allWavBuffers: Buffer[] = [];
  let totalRetries = 0;
  let fallbackUsed = false;

  for (let i = 0; i < subchunks.length; i++) {
    const pieceResult = await synthesizePiece(subchunks[i], options);
    allWavBuffers.push(...pieceResult.wavBuffers);
    totalRetries += pieceResult.retries;
    if (pieceResult.fallbackUsed) fallbackUsed = true;
    hooks?.onProgress?.(i + 1, subchunks.length);
  }

  const pcm = concatWavToPcm(allWavBuffers, 400);
  const ogg = await encodePcmToOgg(pcm, 24000);

  if (ogg.length > MAX_TELEGRAM_AUDIO_BYTES) {
    throw new BookSynthesisError("Chapter audio exceeds Telegram 50MB limit", "SIZE_EXCEEDED");
  }

  const durationSec = pcm.length / 48000;
  return {
    data: ogg,
    format: "ogg",
    durationSec,
    subChunks: subchunks.length,
    retries: totalRetries,
    fallbackUsed,
  };
}
