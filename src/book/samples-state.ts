import fs from "node:fs";
import path from "node:path";
import { logger } from "../utils/logger.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { GEMINI_TTS_VOICES } from "../tts/selection.js";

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

/**
 * On-disk layout: userId -> model -> voice -> record (unchanged from earlier versions).
 * Gemini voice presets are identical across models, so a voice counts as delivered
 * when ANY model entry for the user contains it.
 */
type SamplesCache = Record<string, Record<string, Record<string, SampleRecord>>>;

let stateFilePath: string | null = null;
let stateCache: SamplesCache = {};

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

function ensureStateLoaded(): void {
  if (!stateFilePath) {
    initBookSamplesState(path.join(getRuntimePaths().appHome, "book-samples.json"));
  }
}

/** Returns the delivery record for a voice under any model, or undefined when never delivered. */
export function getDeliveredRecord(userId: number, voice: string): SampleRecord | undefined {
  ensureStateLoaded();
  const byModel = stateCache[String(userId)];
  if (!byModel) return undefined;
  for (const model of Object.keys(byModel)) {
    const record = byModel[model]?.[voice];
    if (record) return record;
  }
  return undefined;
}

/** Persists a delivery record. Call only after Telegram returned a message_id. */
export function saveSampleRecord(
  userId: number,
  model: string,
  voice: string,
  record: SampleRecord,
): void {
  ensureStateLoaded();
  const uKey = String(userId);
  stateCache[uKey] ??= {};
  stateCache[uKey][model] ??= {};
  stateCache[uKey][model][voice] = record;
  flushBookSamplesState();
}

export async function getSamplesStatus(userId: number): Promise<SamplesStatus> {
  const sentVoices = GEMINI_TTS_VOICES.filter((v) => getDeliveredRecord(userId, v) !== undefined);
  const missingVoices = GEMINI_TTS_VOICES.filter((v) => getDeliveredRecord(userId, v) === undefined);
  return { userId, sentVoices, missingVoices };
}
