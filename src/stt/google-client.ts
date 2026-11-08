import { logger } from "../utils/logger.js";
import { getRetryAfterSeconds } from "../tts/provider-retry.js";
import type { GoogleSttMode, GoogleSttModel } from "./google-selection.js";

export const GOOGLE_STT_MAX_SECONDS = 600;
// Raw audio limit. Base64 expands by 4/3, so 14 MiB raw is 19.6 MB of base64 and keeps the
// whole inline request under Gemini's 20 MB request limit with JSON overhead.
export const GOOGLE_STT_MAX_BYTES = 14 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
};

export type SttGoogleErrorKind =
  | "noKey"
  | "rateLimited"
  | "badInput"
  | "failed"
  | "timeout"
  | "tooLong";

export interface GoogleProviderError {
  status: number;
  retryAfterSec?: number;
}

/** Typed Google STT failure; carries no raw provider body. */
export class SttGoogleError extends Error {
  constructor(
    readonly kind: SttGoogleErrorKind,
    message: string,
    readonly providerError?: GoogleProviderError,
  ) {
    super(message);
    this.name = "SttGoogleError";
  }
}

export interface GoogleTranscribeOptions {
  apiKey: string;
  baseUrl: string;
  model: GoogleSttModel;
  mode: GoogleSttMode;
  languageCodes: string[];
  durationSeconds?: number;
  timeoutMs: number;
}

/**
 * Transcribes a voice file with Gemini `gemini-3.5-transcribe` through the
 * Interactions API. The audio is sent inline as base64 (verified shape, see
 * FINDINGS.md); no Files API upload is used.
 *
 * @throws SttGoogleError with a typed `kind` for every expected failure
 */
export async function transcribeWithGoogleClient(
  audio: Buffer,
  filename: string,
  options: GoogleTranscribeOptions,
): Promise<{ text: string }> {
  const mimeType = assertAcceptableAudio(audio, filename, options.durationSeconds);
  logger.debug(
    `[STT] Google transcription: model=${options.model}, mode=${options.mode}, bytes=${audio.length}`,
  );

  const body = {
    model: options.model,
    input: [{ type: "audio", data: audio.toString("base64"), mime_type: mimeType }],
    generation_config: { transcription_config: buildTranscriptionConfig(options) },
  };

  const text = await sendRequest(
    `${options.baseUrl}/interactions`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": options.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    options.timeoutMs,
    async (response) => readTranscript(await response.json()),
  );
  return { text };
}

function buildTranscriptionConfig(options: GoogleTranscribeOptions): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (options.languageCodes.length > 0) {
    config.language_codes = options.languageCodes;
  }
  if (options.mode === "smart") {
    config.mode = "smart";
  }
  return config;
}

/** Validates duration, size and format before any key is used; returns the audio MIME type. */
export function assertAcceptableAudio(
  audio: Buffer,
  filename: string,
  durationSeconds: number | undefined,
): string {
  if (durationSeconds !== undefined && durationSeconds > GOOGLE_STT_MAX_SECONDS) {
    throw new SttGoogleError("tooLong", "Audio exceeds the Google STT duration limit");
  }
  if (audio.length > GOOGLE_STT_MAX_BYTES) {
    throw new SttGoogleError("tooLong", "Audio exceeds the Google STT size limit");
  }
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    throw new SttGoogleError("badInput", "Unsupported audio format for Google STT");
  }
  return mimeType;
}

/**
 * Performs one request bounded by `timeoutMs`, including the body read, and maps
 * every failure to SttGoogleError. Provider response bodies are never kept.
 */
async function sendRequest<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  readResponse: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw await providerFailure(response);
    }
    return await readResponse(response);
  } catch (error) {
    if (error instanceof SttGoogleError) {
      throw error;
    }
    if (controller.signal.aborted) {
      throw new SttGoogleError("timeout", `Google STT request timed out after ${timeoutMs}ms`);
    }
    throw new SttGoogleError("failed", "Google STT request failed");
  } finally {
    clearTimeout(timer);
  }
}

async function providerFailure(response: Response): Promise<SttGoogleError> {
  const body = await response.text().catch(() => "");
  const retryAfterSec = getRetryAfterSeconds(response.headers.get("retry-after"));
  const providerError = { status: response.status, retryAfterSec };
  const message = `Google STT API returned HTTP ${response.status}`;

  if (response.status === 429 || body.includes("RESOURCE_EXHAUSTED")) {
    return new SttGoogleError("rateLimited", message, providerError);
  }
  if (response.status === 400) {
    return new SttGoogleError("badInput", message, providerError);
  }
  return new SttGoogleError("failed", message, providerError);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Reads the transcript from `steps[].content[].text` of `model_output` steps, as
 * verified against the REST response. A completed response without steps means no
 * speech was detected and yields empty text. Any other status is a failure.
 */
function readTranscript(payload: unknown): string {
  if (!isRecord(payload) || typeof payload.status !== "string") {
    throw new SttGoogleError("failed", "Google STT response is invalid");
  }
  if (payload.status !== "completed") {
    throw new SttGoogleError("failed", "Google STT interaction did not complete");
  }
  if (!Array.isArray(payload.steps)) {
    return "";
  }
  const texts: string[] = [];
  for (const step of payload.steps) {
    if (!isRecord(step) || step.type !== "model_output" || !Array.isArray(step.content)) {
      continue;
    }
    for (const item of step.content) {
      if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
        texts.push(item.text);
      }
    }
  }
  return texts.join("");
}
