import fs from "node:fs";
import path from "node:path";
import { InputFile, type Api } from "grammy";
import { logger } from "../utils/logger.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { GEMINI_TTS_VOICES } from "../tts/selection.js";
import { synthesizeGeminiSpeech } from "../tts/client.js";
import { concatWavToPcm, encodePcmToOgg } from "./audio-join.js";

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

export interface SamplesStatus {
  userId: number;
  sentVoices: string[];
  missingVoices: string[];
}

export interface SampleRecord {
  messageId: number;
  fileId: string;
  sentAt: number;
}

type SamplesCache = Record<string, Record<string, Record<string, SampleRecord>>>;

let stateFilePath: string | null = null;
let stateCache: SamplesCache = {};
let audioCacheDir = "/var/opt/opencode-scratch/book-samples";

export function setSamplesAudioCacheDirForTest(dir: string): void {
  audioCacheDir = dir;
}

export function initBookSamplesState(filePath: string): void {
  stateFilePath = filePath;
  stateCache = {};
  if (fs.existsSync(filePath)) {
    try {
      stateCache = JSON.parse(fs.readFileSync(filePath, "utf8")) as SamplesCache;
    } catch (e) {
      logger.warn(`[BookSamples] Failed to read ${filePath}, resetting`, e);
      stateCache = {};
    }
  }
}

export function flushBookSamplesState(): void {
  const targetPath = stateFilePath ?? path.join(getRuntimePaths().appHome, "book-samples.json");
  const tmpPath = `${targetPath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(stateCache, null, 2), "utf8");
    fs.renameSync(tmpPath, targetPath);
  } catch (error) {
    logger.warn("[BookSamples] Failed to persist state", error);
  }
}

function loadStateIfNeeded(): void {
  if (!stateFilePath) {
    initBookSamplesState(path.join(getRuntimePaths().appHome, "book-samples.json"));
  }
}

function getRecord(userId: number, model: string, voice: string): SampleRecord | undefined {
  loadStateIfNeeded();
  return stateCache[String(userId)]?.[model]?.[voice];
}

function saveRecord(userId: number, model: string, voice: string, record: SampleRecord): void {
  loadStateIfNeeded();
  const uKey = String(userId);
  if (!stateCache[uKey]) stateCache[uKey] = {};
  if (!stateCache[uKey][model]) stateCache[uKey][model] = {};
  stateCache[uKey][model][voice] = record;
  flushBookSamplesState();
}

export async function getSamplesStatus(
  userId: number,
  model = "gemini-3.8-flash-tts",
): Promise<SamplesStatus> {
  loadStateIfNeeded();
  const userModelVoices = stateCache[String(userId)]?.[model] ?? {};
  const sentVoices = GEMINI_TTS_VOICES.filter((v) => Boolean(userModelVoices[v]));
  const missingVoices = GEMINI_TTS_VOICES.filter((v) => !userModelVoices[v]);
  return { userId, sentVoices, missingVoices };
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

export async function ensureVoiceSamplesSent(
  api: Api,
  userId: number,
  model: string,
  options?: {
    voices?: string[];
    force?: boolean;
    onProgress?: (sent: number, total: number) => void;
    sleepFn?: (ms: number) => Promise<void>;
  },
): Promise<{
  sent: string[];
  skipped: string[];
  failed: Array<{ voice: string; reason: string }>;
  dmBlocked: boolean;
}> {
  loadStateIfNeeded();
  const voices = options?.voices ?? [...GEMINI_TTS_VOICES];
  const sleep = options?.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const sent: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ voice: string; reason: string }> = [];

  for (let i = 0; i < voices.length; i++) {
    const voice = voices[i];
    const existing = getRecord(userId, model, voice);

    if (existing && !options?.force) {
      skipped.push(voice);
      continue;
    }

    const desc = VOICE_DESCRIPTIONS[voice];
    const caption = desc ? `🎙 ${voice} — ${desc}` : `🎙 ${voice}`;

    try {
      let sentMsg;
      if (existing?.fileId && options?.force) {
        sentMsg = await api.sendVoice(userId, existing.fileId, { caption });
      } else {
        const audioBuf = await getOrSynthesizeSampleOgg(model, voice);
        sentMsg = await api.sendVoice(userId, new InputFile(audioBuf, `${voice}.ogg`), { caption });
      }

      saveRecord(userId, model, voice, {
        messageId: sentMsg.message_id,
        fileId: sentMsg.voice?.file_id ?? "",
        sentAt: Date.now(),
      });
      sent.push(voice);
      options?.onProgress?.(sent.length, voices.length);
      await sleep(250);
    } catch (err) {
      if (isDmBlocked(err)) {
        logger.warn(`[BookSamples] User ${userId} blocked DM or chat not found: ${String(err)}`);
        failed.push({ voice, reason: "DM blocked" });
        return { sent, skipped, failed, dmBlocked: true };
      }

      const retryAfter = (err as { parameters?: { retry_after?: number } })?.parameters?.retry_after;
      if (retryAfter) {
        await sleep(retryAfter * 1000);
        i--;
        continue;
      }

      logger.error(`[BookSamples] Failed to send voice sample ${voice} to user ${userId}`, err);
      failed.push({ voice, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  return { sent, skipped, failed, dmBlocked: false };
}
