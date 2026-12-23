import { randomBytes } from "node:crypto";
import { Agent } from "undici";
import { config } from "../config.js";
import { getSttSettings } from "../settings/manager.js";
import { logger } from "../utils/logger.js";
import { transcribeWithGoogle } from "./google-transcribe.js";
import type { SttModelId } from "./model.js";
import { getSttQueueObserver, type SttQueueObserver, type SttQueueStatus } from "./queue-observer.js";
import { createSttServiceClient } from "./service-client.js";
import { SttServiceError, classifyFetchFailure, kindForHttpStatus } from "./service-error.js";

const STT_FALLBACK_TIMEOUT_MS = 120_000;
// L-78: measured local Whisper worst case, 4.8–5.0 wall seconds/audio-second (2026-12-23).
const STT_SECONDS_PER_AUDIO_SECOND = 5;
// L-79: fixed allowance for request setup and response transfer.
const STT_BASE_SECONDS = 30;
// L-84: measured FIFO queue wait is variable; allow one hour before per-request inference deadline.
const MAX_QUEUE_WAIT_SECONDS = 3_600;

export interface SttResult {
  text: string;
}

export interface TranscribeAudioOptions {
  durationSeconds?: number;
  timeoutMs?: number;
}

/**
 * The service rejected the transcription because the requested model is not installed.
 * `installed` lists the installed models from GET /v1/models, or `null` when that is unavailable.
 */
export class SttModelNotInstalledError extends Error {
  constructor(
    readonly model: string,
    readonly installed: readonly SttModelId[] | null = null,
  ) {
    super(`STT model is not installed: ${model}`);
    this.name = "SttModelNotInstalledError";
  }
}

const MODEL_NOT_INSTALLED_PATTERN = /^model_not_installed:\s*(\S+)/;

function parseNotInstalledModel(body: string): string | null {
  try {
    const detail: unknown = JSON.parse(body).detail;
    const match = typeof detail === "string" ? MODEL_NOT_INSTALLED_PATTERN.exec(detail) : null;
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Returns the STT request timeout for audio of the given duration.
 * Falls back to 120 s when the duration is unknown or not a finite positive number.
 */
export function computeSttTimeoutMs(durationSeconds?: number): number {
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return STT_FALLBACK_TIMEOUT_MS;
  }

  // undici rejects non-integer timeouts, and ffprobe durations are fractional.
  return Math.ceil((durationSeconds * STT_SECONDS_PER_AUDIO_SECOND + STT_BASE_SECONDS) * 1000);
}

/**
 * Returns true if an STT provider can be used. Google is selected in settings and its
 * key availability is checked per request, so a missing key is reported by the Google
 * path as `noKey`. Local needs STT_API_URL and STT_API_KEY.
 */
export function isSttConfigured(): boolean {
  if (getSttSettings().provider === "google") {
    return true;
  }
  return Boolean(config.stt.apiUrl && config.stt.apiKey);
}

async function listInstalledModels(): Promise<SttModelId[] | null> {
  const status = await createSttServiceClient({
    baseUrl: config.stt.apiUrl,
    apiKey: config.stt.apiKey,
  }).status();
  if (!status.ok) {
    return null;
  }
  return status.value.models.filter((model) => model.installed === true).map((model) => model.id);
}

/** How often the position in the shared whisper queue is polled while a request is in flight. */
export const QUEUE_POLL_INTERVAL_MS = 5_000;
const QUEUE_POLL_TIMEOUT_MS = 3_000;

function startQueuePolling(jobId: string, observer: SttQueueObserver): ReturnType<typeof setInterval> {
  const poll = async (): Promise<void> => {
    try {
      const response = await fetch(`${config.stt.apiUrl}/queue/${jobId}`, {
        headers: { Authorization: `Bearer ${config.stt.apiKey}` },
        signal: AbortSignal.timeout(QUEUE_POLL_TIMEOUT_MS),
      });
      if (!response.ok) return;
      const status = (await response.json()) as Partial<SttQueueStatus>;
      if ((status.state === "queued" || status.state === "running") && typeof status.position === "number" && typeof status.total === "number") {
        observer({ state: status.state, position: status.position, total: status.total });
      }
    } catch {
      // Queue visibility is best effort; the transcription itself is unaffected.
    }
  };
  return setInterval(() => void poll(), QUEUE_POLL_INTERVAL_MS);
}

async function postTranscription(
  audioBuffer: Buffer,
  filename: string,
  model: string,
  timeoutMs: number,
): Promise<SttResult> {
  const url = `${config.stt.apiUrl}/audio/transcriptions`;

  const formData = new FormData();
  formData.append("file", new Blob([new Uint8Array(audioBuffer)]), filename);
  formData.append("model", model);
  formData.append("response_format", "json");

  if (config.stt.language) {
    formData.append("language", config.stt.language);
  }

  logger.debug(
    `[STT] Sending transcription request: url=${url}, model=${model}, filename=${filename}, size=${audioBuffer.length} bytes`,
  );

  const observer = getSttQueueObserver();
  const jobId = observer ? `bot-${randomBytes(6).toString("hex")}` : undefined;
  const controller = new AbortController();
  // L-84: bound queue observation separately so queued jobs do not consume inference budget.
  let queueTimeout: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const startTimeout = (): void => {
    if (timeout !== undefined) return;
    timeout = setTimeout(() => controller.abort(), timeoutMs);
  };
  if (!observer) startTimeout();
  if (observer) queueTimeout = setTimeout(() => controller.abort(), MAX_QUEUE_WAIT_SECONDS * 1000);
  const queueObserver = observer;
  const reportQueue: typeof observer = queueObserver ? (status) => {
    if (status.state === "running") {
      if (queueTimeout !== undefined) clearTimeout(queueTimeout);
      startTimeout();
    }
    queueObserver(status);
  } : undefined;
  const poller = observer && jobId ? startQueuePolling(jobId, (status) => reportQueue?.(status)) : undefined;
  // undici's default headersTimeout/bodyTimeout (300s) would cut long transcriptions
  // before our own timeoutMs; align them with it.
  const undiciTimeoutMs = Math.ceil(timeoutMs + MAX_QUEUE_WAIT_SECONDS * 1000);
  const dispatcher = new Agent({ headersTimeout: undiciTimeoutMs, bodyTimeout: undiciTimeoutMs });

  // The undici package and Node's bundled undici-types declare different Dispatcher types.
  const init: RequestInit = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.stt.apiKey}`,
      ...(jobId ? { "X-Job-Id": jobId } : {}),
    },
    body: formData,
    signal: controller.signal,
    dispatcher: dispatcher as unknown as RequestInit["dispatcher"],
  };

  try {
    const response = await fetch(url, init);

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      if (response.status === 409) {
        const missingModel = parseNotInstalledModel(errorBody);
        if (missingModel) {
          logger.warn(`[STT] Service rejected transcription: model_not_installed, requested=${model}, reported=${missingModel}`);
          throw new SttModelNotInstalledError(missingModel);
        }
      }
      throw new SttServiceError(
        kindForHttpStatus(response.status, errorBody),
        `STT API returned HTTP ${response.status}: ${errorBody || response.statusText}`,
        response.status,
      );
    }

    const data = (await response.json()) as { text?: string };

    if (typeof data.text !== "string") {
      throw new SttServiceError("failed", "STT API response does not contain a text field");
    }

    logger.debug(`[STT] Transcription result: ${data.text.length} chars`);

    return { text: data.text };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new SttServiceError("timeout", `STT request timed out after ${timeoutMs}ms`);
    }

    throw classifyFetchFailure(err) ?? err;
  } finally {
    clearTimeout(timeout);
    clearTimeout(queueTimeout);
    if (poller) clearInterval(poller);
    void dispatcher.close().catch(() => {});
  }
}

/**
 * Transcribes an audio buffer using a Whisper-compatible API (OpenAI / Groq / etc.).
 *
 * Sends a multipart/form-data POST to `{STT_API_URL}/audio/transcriptions`.
 * If the configured model is not installed on the service, retries once with the first
 * installed model from GET /v1/models. The configured setting is not changed.
 *
 * @param audioBuffer - Raw audio file bytes (ogg, mp3, wav, m4a, webm, etc.)
 * @param filename    - Original filename with extension (used by the API to detect format)
 * @param options     - Optional `durationSeconds` (scales the timeout) or explicit `timeoutMs` (wins)
 * @returns Transcribed text
 * @throws Error if STT is not configured, the request fails, or the response is invalid
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  filename: string,
  options?: TranscribeAudioOptions,
): Promise<SttResult> {
  const settings = getSttSettings();
  if (settings.provider === "google") {
    const timeoutMs = options?.timeoutMs ?? computeSttTimeoutMs(options?.durationSeconds);
    return transcribeWithGoogle(audioBuffer, filename, {
      model: settings.google.model,
      mode: settings.google.mode,
      durationSeconds: options?.durationSeconds,
      timeoutMs,
    });
  }

  if (!isSttConfigured()) {
    throw new Error("STT is not configured: STT_API_URL and STT_API_KEY are required");
  }

  const model = settings.model;
  const timeoutMs = options?.timeoutMs ?? computeSttTimeoutMs(options?.durationSeconds);

  try {
    return await postTranscription(audioBuffer, filename, model, timeoutMs);
  } catch (err) {
    if (!(err instanceof SttModelNotInstalledError)) {
      throw err;
    }

    const installed = await listInstalledModels();
    const fallback = installed?.[0];
    if (!fallback) {
      throw new SttModelNotInstalledError(err.model, installed);
    }

    logger.warn(
      `[STT] Model ${err.model} is not installed; retrying once with installed model ${fallback} (requested=${model})`,
    );
    try {
      return await postTranscription(audioBuffer, filename, fallback, timeoutMs);
    } catch (retryErr) {
      if (retryErr instanceof SttModelNotInstalledError) {
        throw new SttModelNotInstalledError(model, installed);
      }
      throw retryErr;
    }
  }
}
