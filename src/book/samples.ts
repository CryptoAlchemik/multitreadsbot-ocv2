import fs from "node:fs";
import path from "node:path";
import { InputFile, type Api } from "grammy";
import { logger } from "../utils/logger.js";
import { GEMINI_TTS_VOICES } from "../tts/selection.js";
import { synthesizeGeminiSpeech } from "../tts/client.js";
import { getTelegramRetryAfterMs } from "../bot/utils/send-with-markdown-fallback.js";
import { concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import { isTtsRateLimitError, withTtsRateLimitRetry, type SleepFn } from "./rate-limit.js";
import {
  getDeliveredRecord,
  saveSampleRecord,
  type SampleRecord,
} from "./samples-state.js";

export {
  flushBookSamplesState,
  getSamplesStatus,
  initBookSamplesState,
  type SampleRecord,
  type SamplesStatus,
} from "./samples-state.js";

export const SAMPLE_TEXT_RU =
  "В тишине вечерней библиотеки шелестели страницы старых книг, хранящих забытые тайны столетий. За окном мягко падал первый снег, укутывая город в безмолвный белый покров.";

export const SAMPLE_TEXT_EN =
  "In the quiet of the evening library, the pages of ancient books rustled with long-forgotten secrets. Outside, the first snow was falling gently, wrapping the city in silent white.";

const VOICE_DESCRIPTIONS: Record<string, string> = {
  Kore: "Calm, balanced",
  Puck: "Playful, energetic",
  Charon: "Deep, resonant",
  Zephyr: "Soft, gentle",
  Aoede: "Melodic, expressive",
  Fenrir: "Strong, commanding",
  Leda: "Warm, clear",
  Orus: "Steady, authoritative",
};

/** Telegram allows roughly one message per second per chat; keep sends paced. */
const SEND_INTERVAL_MS = 1100;
const MAX_TELEGRAM_ATTEMPTS = 3;

let audioCacheDir = "/var/opt/opencode-scratch/book-samples";

export function setSamplesAudioCacheDirForTest(dir: string): void {
  audioCacheDir = dir;
}

export interface SamplesRunResult {
  sent: string[];
  skipped: string[];
  failed: Array<{ voice: string; reason: string }>;
  dmBlocked: boolean;
}

const activeRuns = new Map<number, Promise<SamplesRunResult>>();

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDmBlocked(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { error_code?: number; description?: string };
  return (
    e.error_code === 403 ||
    (e.error_code === 400 && typeof e.description === "string" && /chat not found/i.test(e.description))
  );
}

async function getOrSynthesizeSampleOgg(model: string, voice: string): Promise<Buffer> {
  const filePath = path.join(audioCacheDir, `${model}_${voice}.ogg`);
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath);
  }
  logger.info(`[BookSamples] Synthesizing voice sample for ${model}/${voice}`);
  const wav = await synthesizeGeminiSpeech(SAMPLE_TEXT_RU, { model, voice });
  const pcm = concatWavToPcm([wav], 0);
  const ogg = await encodePcmToOgg(pcm, 24000);
  try {
    fs.mkdirSync(audioCacheDir, { recursive: true });
    fs.writeFileSync(filePath, ogg);
  } catch (err) {
    logger.warn(`[BookSamples] Failed to cache sample audio on disk: ${String(err)}`);
  }
  return ogg;
}

/** Retries a Telegram call on `retry_after` (429) a bounded number of times. */
async function withTelegramRetry<T>(operation: () => Promise<T>, sleep: SleepFn): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      const waitMs = getTelegramRetryAfterMs(err);
      if (!waitMs || attempt >= MAX_TELEGRAM_ATTEMPTS) throw err;
      logger.warn(`[BookSamples] Telegram rate limit, waiting ${waitMs}ms`);
      await sleep(waitMs + 100);
    }
  }
}

async function deliverVoice(
  api: Api,
  userId: number,
  model: string,
  voice: string,
  sleep: SleepFn,
): Promise<void> {
  const ogg = await withTtsRateLimitRetry(() => getOrSynthesizeSampleOgg(model, voice), sleep);
  const desc = VOICE_DESCRIPTIONS[voice];
  const caption = desc ? `🎙 ${voice} — ${desc}` : `🎙 ${voice}`;
  const sentMsg = await withTelegramRetry(
    () => api.sendVoice(userId, new InputFile(ogg, `${voice}.ogg`), { caption }),
    sleep,
  );
  if (!sentMsg.message_id) {
    throw new Error("Telegram returned no message_id for voice sample");
  }
  const record: SampleRecord = {
    messageId: sentMsg.message_id,
    fileId: sentMsg.voice?.file_id ?? "",
    sentAt: Date.now(),
  };
  saveSampleRecord(userId, model, voice, record);
}

async function runSamples(
  api: Api,
  userId: number,
  model: string,
  sleep: SleepFn,
): Promise<SamplesRunResult> {
  const result: SamplesRunResult = { sent: [], skipped: [], failed: [], dmBlocked: false };

  for (const voice of GEMINI_TTS_VOICES) {
    if (getDeliveredRecord(userId, voice)) {
      result.skipped.push(voice);
      continue;
    }

    try {
      await deliverVoice(api, userId, model, voice, sleep);
      result.sent.push(voice);
    } catch (err) {
      if (isDmBlocked(err)) {
        logger.warn(`[BookSamples] User ${userId} blocked DM or chat not found: ${String(err)}`);
        result.failed.push({ voice, reason: "DM blocked" });
        result.dmBlocked = true;
        return result;
      }
      if (isTtsRateLimitError(err)) {
        // Still rate limited after waiting: pause the run, the user can retry later.
        logger.warn(`[BookSamples] TTS still rate limited, pausing samples for user ${userId}`);
        result.failed.push({ voice, reason: "rate limited" });
        return result;
      }
      logger.error(`[BookSamples] Failed to send voice sample ${voice} to user ${userId}`, err);
      result.failed.push({ voice, reason: err instanceof Error ? err.message : String(err) });
    }
    // Paced after success and after a failed send, so the next Telegram call stays within the limit.
    await sleep(SEND_INTERVAL_MS);
  }

  return result;
}

/**
 * Sends the voice samples that the user has not received yet.
 *
 * Calls for the same user share one in-flight run (no duplicate sends). Each
 * delivered voice is persisted right after Telegram returns a message_id.
 */
export function ensureVoiceSamplesSent(
  api: Api,
  userId: number,
  model: string,
  options?: { sleepFn?: SleepFn },
): Promise<SamplesRunResult> {
  const running = activeRuns.get(userId);
  if (running) return running;

  const sleep = options?.sleepFn ?? defaultSleep;
  const run = runSamples(api, userId, model, sleep).finally(() => {
    activeRuns.delete(userId);
  });
  activeRuns.set(userId, run);
  return run;
}
