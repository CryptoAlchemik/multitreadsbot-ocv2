import { logger } from "../utils/logger.js";
import { GEMINI_TTS_MODELS } from "../tts/selection.js";
import { pcmToWav, synthesizeGeminiSpeech, TtsProviderError } from "../tts/client.js";
import type { SynthesizeOptions } from "./types.js";
import { BOOK_AUDIO_SAMPLE_RATE, BOOK_CHARS_PER_SECOND } from "./types.js";
import { splitInHalf } from "./chunk.js";
import { concatWavToPcm, parseWavInfo } from "./audio-join.js";
import { isTtsRateLimitError } from "./rate-limit.js";
import type { KeyCooldownStore } from "./key-cooldown-store.js";
import {
  BookGeminiKeyCoolingError,
  keyStore,
  recordKeyRateLimit,
  resolveNextAvailableBookKey,
  resolveBookKeyLease,
  type BookKeyLease,
} from "./key-gate.js";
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

export const DEFAULT_CHARS_PER_SECOND = BOOK_CHARS_PER_SECOND;
export const FALLBACK_GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts";
const CHAPTER_REQUEST_TIMEOUT_MS = 300_000;
const SPLIT_SILENCE_MS = 400;

export interface SubChunkAudio {
  wav: Buffer;
  durationSec: number;
  retries: number;
  fallbackUsed: boolean;
}

export interface SynthesizeChapterOptions extends SynthesizeOptions {
  charsPerSecond?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Book-selected pool key ID; undefined uses the primary key. Never switches keys on failure. */
  keyId?: string;
  apiKeyOverride?: string;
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
      const backoffMs = attempt === 1 ? 2000 : 5000;
      await sleep(backoffMs, options.signal);
    }

    try {
      const wav = await synthesizeGeminiSpeech(text, {
        model: options.model,
        voice: options.voice,
        timeoutMs: CHAPTER_REQUEST_TIMEOUT_MS,
        signal: options.signal,
        apiKeyOverride: options.apiKeyOverride,
      });

      if (!wav || wav.length === 0) {
        throw new BookSynthesisError("Empty audio response", "INVALID_AUDIO", { text });
      }

      const info = parseWavInfo(wav);
      if (info.sampleRate !== BOOK_AUDIO_SAMPLE_RATE || info.channels !== 1 || info.bitsPerSample !== 16) {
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
      // A 429 is quota, not transient: more attempts, splits or fallback would only burn quota.
      if (isTtsRateLimitError(err)) {
        throw new BookSynthesisError("TTS provider rate limit exhausted", "RATE_LIMIT", { text }, err);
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
        apiKeyOverride: options.apiKeyOverride,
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
 * The book keeps its selected key after a rotation, so a later sub-chunk can start
 * on a key that is already cooling. Move to another available key; pause (rethrow)
 * only when none is left.
 */
async function resolveStartingKeyLease(keyId: string | undefined, store: KeyCooldownStore): Promise<BookKeyLease> {
  try {
    return await resolveBookKeyLease(keyId, store, Date.now());
  } catch (error) {
    if (!(error instanceof BookGeminiKeyCoolingError)) throw error;
    const next = await resolveNextAvailableBookKey(error.keyId, store, Date.now());
    if (!next) throw error;
    logger.warn("[BookSynth] Selected Gemini key is cooling; starting on another available key");
    return next;
  }
}

/**
 * Synthesizes one sub-chunk into a single validated 24 kHz mono WAV, using the
 * retry ladder (retries, split in half, fallback model). A 429 waits and retries.
 */
export async function synthesizeSubChunk(
  text: string,
  options: SynthesizeChapterOptions,
): Promise<SubChunkAudio> {
  if (options.signal?.aborted) {
    throw new BookSynthesisError("Synthesis aborted", "ABORTED");
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new BookSynthesisError("Empty sub-chunk text", "INVALID_AUDIO");
  }

  const store = keyStore();
  let lease = await resolveStartingKeyLease(options.keyId, store);
  let piece: PieceResult;
  while (true) {
    try {
      piece = await synthesizePiece(trimmed, { ...options, apiKeyOverride: lease.apiKey });
      break;
    } catch (error) {
      if (!(error instanceof BookSynthesisError && error.code === "RATE_LIMIT" && error.cause instanceof TtsProviderError)) {
        throw error;
      }
      const coolingError = await recordKeyRateLimit(lease.keyId, error.cause, new Date(), store);
      if (!coolingError.durable) throw coolingError;
      const next = await resolveNextAvailableBookKey(lease.keyId, store, Date.now());
      if (!next) throw coolingError;
      logger.warn("[BookSynth] Gemini key rate limited; retrying on another available key");
      lease = next;
    }
  }
  const wav =
    piece.wavBuffers.length === 1
      ? piece.wavBuffers[0]
      : pcmToWav(concatWavToPcm(piece.wavBuffers, SPLIT_SILENCE_MS), BOOK_AUDIO_SAMPLE_RATE);

  return {
    wav,
    durationSec: parseWavInfo(wav).durationSec,
    retries: piece.retries,
    fallbackUsed: piece.fallbackUsed,
  };
}
