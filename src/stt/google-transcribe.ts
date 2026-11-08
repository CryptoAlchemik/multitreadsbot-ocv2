import { config } from "../config.js";
import { keyStore, loadCatalogForConfig, recordKeyRateLimit } from "../book/key-gate.js";
import type { KeyCooldownStore } from "../book/key-cooldown-store.js";
import { TtsProviderError } from "../tts/client.js";
import { logger } from "../utils/logger.js";
import {
  SttGoogleError,
  transcribeWithGoogleClient,
  type GoogleTranscribeOptions,
} from "./google-client.js";
import type { GoogleSttMode, GoogleSttModel } from "./google-selection.js";
import { toGeminiLanguageCodes } from "./google-language.js";
import { assertAcceptableAudio } from "./google-client.js";

const GEMINI_DEFAULT_API_URL = "https://generativelanguage.googleapis.com/v1beta";
const ENV_KEY_ID = "stt-env-key";

export interface GoogleSttRequest {
  model: GoogleSttModel;
  mode: GoogleSttMode;
  durationSeconds?: number;
  timeoutMs: number;
}

interface KeyCandidate {
  keyId: string;
  apiKey: string;
}

/**
 * Transcribes with Google Gemini using an available key. A 429 cools that key and
 * allows exactly one retry on another key; every other failure is returned as is.
 */
export async function transcribeWithGoogle(
  audio: Buffer,
  filename: string,
  request: GoogleSttRequest,
): Promise<{ text: string }> {
  assertAcceptableAudio(audio, filename, request.durationSeconds);
  const store = keyStore();
  const first = await leaseKey(request.model, store, new Set());
  if (!first) {
    throw new SttGoogleError("noKey", "No Google STT key is available");
  }

  try {
    return await runOnKey(audio, filename, request, first);
  } catch (error) {
    if (!isRateLimited(error)) {
      throw error;
    }
    await coolKey(first.keyId, error, store);
    const second = await leaseKey(request.model, store, new Set([first.keyId]));
    if (!second) {
      throw error;
    }
    logger.warn("[STT] Google key rate limited; retrying once on another key");
    try {
      return await runOnKey(audio, filename, request, second);
    } catch (retryError) {
      if (isRateLimited(retryError)) {
        await coolKey(second.keyId, retryError, store);
      }
      throw retryError;
    }
  }
}

function isRateLimited(error: unknown): error is SttGoogleError {
  return error instanceof SttGoogleError && error.kind === "rateLimited";
}

function runOnKey(
  audio: Buffer,
  filename: string,
  request: GoogleSttRequest,
  candidate: KeyCandidate,
): Promise<{ text: string }> {
  const options: GoogleTranscribeOptions = {
    apiKey: candidate.apiKey,
    baseUrl: config.stt.googleApiUrl || GEMINI_DEFAULT_API_URL,
    model: request.model,
    mode: request.mode,
    languageCodes: config.stt.language ? toGeminiLanguageCodes(config.stt.language) : [],
    durationSeconds: request.durationSeconds,
    timeoutMs: request.timeoutMs,
  };
  return transcribeWithGoogleClient(audio, filename, options);
}

async function leaseKey(
  model: GoogleSttModel,
  store: KeyCooldownStore,
  excluded: Set<string>,
): Promise<KeyCandidate | undefined> {
  for (const candidate of await listCandidates(model)) {
    if (excluded.has(candidate.keyId)) {
      continue;
    }
    const availability = await store.getAvailability(candidate.keyId, Date.now());
    if (availability.available) {
      return candidate;
    }
  }
  return undefined;
}

async function listCandidates(model: GoogleSttModel): Promise<KeyCandidate[]> {
  if (config.stt.googleApiKey) {
    return [{ keyId: ENV_KEY_ID, apiKey: config.stt.googleApiKey }];
  }
  const catalog = await loadCatalogForConfig();
  return catalog.entries
    .filter((entry) => entry.sttModels.includes(model))
    .map((entry) => ({ keyId: entry.id, apiKey: entry.apiKey }));
}

async function coolKey(keyId: string, error: SttGoogleError, store: KeyCooldownStore): Promise<void> {
  // parseGeminiCooldown accepts only TtsProviderError; wrap the 429 so the shared cooldown rules apply.
  const providerError = new TtsProviderError(
    error.message,
    429,
    undefined,
    error.providerError?.retryAfterSec,
  );
  await recordKeyRateLimit(keyId, providerError, new Date(), store);
}
