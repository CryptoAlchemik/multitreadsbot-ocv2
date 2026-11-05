import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import type { SynthesizeOptions } from "../book/types.js";
import { ensurePiperService, isPiperAutostartEnabled } from "./piper-service.js";
import { assertNotTruncated, collectInlineAudio } from "./gemini-audio.js";
import { pcmToWav } from "./wav.js";
import { extractRateLimitRetryHint, getRetryAfterSeconds } from "./provider-retry.js";
import {
  getEffectiveGeminiModel,
  getEffectiveGeminiVoice,
  getEffectivePiperVoice,
  getEffectiveTtsProvider,
  isProviderConfigured,
  usesGeminiInteractionsApi,
} from "./selection.js";

const TTS_REQUEST_TIMEOUT_MS = 120_000;

export interface TtsResult {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

/** Error returned by a TTS provider; `status` is the HTTP status when known. */
export class TtsProviderError extends Error {
  readonly retryHint?: string;
  readonly retryAfterDate?: string;

  constructor(
    message: string,
    readonly status?: number,
    readonly providerMessage?: string,
    readonly retryAfterSec?: number,
    readonly retryAfter?: string,
    retryAfterDate?: string,
    retryHint?: string,
  ) {
    super(message);
    this.name = "TtsProviderError";
    this.retryHint = retryHint ?? extractRateLimitRetryHint(providerMessage);
    this.retryAfterDate = retryAfterDate;
  }
}

/** Reads only the bounded retry-duration token from a 429 body; the raw body is never kept. */
async function readRetryHint(response: Response): Promise<string | undefined> {
  if (response.status !== 429) return undefined;
  return extractRateLimitRetryHint(await response.text().catch(() => ""));
}

const GEMINI_DEFAULT_API_URL = "https://generativelanguage.googleapis.com/v1beta";
const GCLOUD_DEFAULT_API_URL = "https://texttospeech.googleapis.com/v1";

const GEMINI_DEFAULT_SAMPLE_RATE = 24000;

/**
 * Returns true if the active TTS provider has its credentials configured.
 *
 * - openai: TTS_API_URL + TTS_API_KEY (OpenAI-compatible `/audio/speech`)
 * - gemini: TTS_GEMINI_API_KEY (Google Gemini Developer API `:generateContent`)
 * - gcloud: TTS_GCLOUD_API_KEY (Google Cloud Text-to-Speech `text:synthesize`)
 * - piper: TTS_PIPER_API_URL (local Piper service from `tts-local/piper_server.py`)
 *
 * The active provider is the one chosen in the /tts wizard (when still configured),
 * otherwise TTS_PROVIDER.
 */
export function isTtsConfigured(): boolean {
  return isProviderConfigured(getEffectiveTtsProvider());
}

export interface SynthesizeSpeechOptions {
  apiKeyOverride?: string;
}

/**
 * Synthesizes speech for the given text using the configured TTS provider.
 *
 * @param text - Text to speak
 * @param options - Optional synthesis options (e.g. per-call key override)
 * @returns Audio buffer plus a Telegram-friendly filename and MIME type
 * @throws Error if TTS is not configured, the request fails, or the response is invalid
 */
export async function synthesizeSpeech(
  text: string,
  options?: SynthesizeSpeechOptions,
): Promise<TtsResult> {
  if (!isTtsConfigured()) {
    throw new Error("TTS is not configured: set TTS provider credentials");
  }

  const input = text.trim();
  if (!input) {
    throw new Error("TTS input text is empty");
  }

  switch (getEffectiveTtsProvider()) {
    case "gemini":
      return usesGeminiInteractionsApi(getEffectiveGeminiModel())
        ? synthesizeWithGeminiInteractions(
            input,
            undefined,
            undefined,
            undefined,
            undefined,
            options?.apiKeyOverride,
          )
        : synthesizeWithGemini(
            input,
            undefined,
            undefined,
            undefined,
            undefined,
            options?.apiKeyOverride,
          );
    case "gcloud":
      return synthesizeWithGcloud(input);
    case "piper":
      return synthesizeWithPiper(input);
    case "openai":
    default:
      return synthesizeWithOpenAi(input);
  }
}

/* -------------------------------------------------------------------------- */
/* OpenAI-compatible providers (OpenAI, Groq, Kokoro, etc.)                    */
/* -------------------------------------------------------------------------- */

async function synthesizeWithOpenAi(input: string): Promise<TtsResult> {
  const url = `${config.tts.apiUrl}/audio/speech`;

  logger.debug(
    `[TTS] Sending speech synthesis request: url=${url}, model=${config.tts.model}, voice=${config.tts.voice}, chars=${input.length}`,
  );

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.tts.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.tts.model,
        voice: config.tts.voice,
        input,
        response_format: "mp3",
      }),
    },
    async (response) => {
      if (!response.ok) {
        const providerMessage = await readErrorBody(response);
        throw new TtsProviderError(
          `TTS API returned HTTP ${response.status}: ${providerMessage}`,
          response.status,
          providerMessage,
        );
      }

      const buffer = Buffer.from(await response.arrayBuffer());

      if (buffer.length === 0) {
        throw new Error("TTS API returned an empty audio response");
      }

      logger.debug(`[TTS] Generated speech audio: ${buffer.length} bytes`);

      return {
        buffer,
        filename: "assistant-reply.mp3",
        mimeType: "audio/mpeg",
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Google Gemini Developer API (gemini-2.5-flash-preview-tts)                  */
/* -------------------------------------------------------------------------- */

async function synthesizeWithGemini(
  input: string,
  model = getEffectiveGeminiModel(),
  voice = getEffectiveGeminiVoice(),
  timeoutMs = TTS_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal,
  apiKey = config.tts.geminiApiKey,
): Promise<TtsResult> {
  if (!apiKey) {
    throw new Error("TTS is not configured: Gemini API key is missing");
  }
  const apiUrl = config.tts.geminiApiUrl || GEMINI_DEFAULT_API_URL;
  const url = `${apiUrl}/models/${model}:generateContent`;

  // Gemini TTS models require an explicit prompt instruction to read the text
  // aloud, avoiding 400 Bad Request ("Model tried to generate text...").
  const promptText = /^read\b/i.test(input) ? input : `Read out loud: ${input}`;

  logger.debug(
    `[TTS] Gemini speech synthesis: url=${url}, model=${model}, voice=${voice}, chars=${input.length}`,
  );

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voice },
            },
          },
        },
      }),
    },
    async (response) => {
      if (!response.ok) {
        const retryHeader = response.headers.get("retry-after");
        throw new TtsProviderError(
          `Gemini TTS API returned HTTP ${response.status}`,
          response.status,
          undefined,
          getRetryAfterSeconds(retryHeader),
          retryHeader ?? undefined,
          undefined,
          await readRetryHint(response),
        );
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          finishReason?: string;
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };

      const candidate = data.candidates?.[0];
      assertNotTruncated(candidate?.finishReason);
      const audio = collectInlineAudio(
        (candidate?.content?.parts ?? []).map((part) => part.inlineData ?? {}),
        "audio/mpeg",
      );

      if (!audio) {
        throw new Error("Gemini TTS API response does not contain audio data");
      }

      const rawBuffer = audio.data;
      const mimeType = audio.mimeType;

      if (rawBuffer.length === 0) {
        throw new Error("Gemini TTS API returned an empty audio response");
      }

      logger.debug(`[TTS] Gemini generated speech audio: ${rawBuffer.length} bytes, ${mimeType}`);

      if (isPcmMimeType(mimeType)) {
        const sampleRate = parseSampleRate(mimeType);
        return {
          buffer: pcmToWav(rawBuffer, sampleRate),
          filename: "assistant-reply.wav",
          mimeType: "audio/wav",
        };
      }

      return {
        buffer: rawBuffer,
        filename: mimeType === "audio/mpeg" ? "assistant-reply.mp3" : "assistant-reply.audio",
        mimeType,
      };
    },
    timeoutMs,
    signal,
  );
}

/**
 * Gemini 3.x TTS models use the Interactions API (`POST /interactions`); the audio
 * comes back base64-encoded as a step content item (WAV for unary requests).
 */
async function synthesizeWithGeminiInteractions(
  input: string,
  model = getEffectiveGeminiModel(),
  voice = getEffectiveGeminiVoice(),
  timeoutMs = TTS_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal,
  apiKey = config.tts.geminiApiKey,
): Promise<TtsResult> {
  if (!apiKey) {
    throw new Error("TTS is not configured: Gemini API key is missing");
  }
  const apiUrl = config.tts.geminiApiUrl || GEMINI_DEFAULT_API_URL;
  const url = `${apiUrl}/interactions`;

  logger.debug(
    `[TTS] Gemini Interactions speech synthesis: url=${url}, model=${model}, voice=${voice}, chars=${input.length}`,
  );

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input,
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice }] },
      }),
    },
    async (response) => {
      if (!response.ok) {
        const retryHeader = response.headers.get("retry-after");
        throw new TtsProviderError(
          `Gemini Interactions API returned HTTP ${response.status}`,
          response.status,
          undefined,
          getRetryAfterSeconds(retryHeader),
          retryHeader ?? undefined,
          undefined,
          await readRetryHint(response),
        );
      }

      const data = (await response.json()) as {
        steps?: Array<{ content?: Array<{ mime_type?: string; data?: string }> }>;
      };

      const items = data.steps?.flatMap((step) => step.content ?? []) ?? [];
      const audio = collectInlineAudio(
        items.map((item) => ({ mimeType: item.mime_type, data: item.data })),
        "audio/wav",
      );

      if (!audio) {
        throw new Error("Gemini Interactions API response does not contain audio data");
      }

      const rawBuffer = audio.data;
      const mimeType = audio.mimeType;

      logger.debug(
        `[TTS] Gemini Interactions generated speech audio: ${rawBuffer.length} bytes, ${mimeType}`,
      );

      if (isPcmMimeType(mimeType)) {
        return {
          buffer: pcmToWav(rawBuffer, parseSampleRate(mimeType)),
          filename: "assistant-reply.wav",
          mimeType: "audio/wav",
        };
      }

      return {
        buffer: rawBuffer,
        filename: mimeType === "audio/mpeg" ? "assistant-reply.mp3" : "assistant-reply.wav",
        mimeType,
      };
    },
    timeoutMs,
    signal,
  );
}

/**
 * Synthesizes speech using Google Gemini with explicit model/voice options.
 * `apiKeyOverride` is used only when given (book key pool); otherwise the
 * configured primary key is used. An explicit empty override never falls back.
 *
 * @param text - Text to synthesize
 * @param options - Gemini model, voice, optional signal, timeoutMs, and apiKeyOverride
 * @returns Audio buffer (WAV format)
 */
export async function synthesizeGeminiSpeech(
  text: string,
  options: SynthesizeOptions & { timeoutMs?: number; apiKeyOverride?: string },
): Promise<Buffer> {
  const apiKey = options.apiKeyOverride ?? config.tts.geminiApiKey;
  if (!apiKey) {
    throw new Error("TTS is not configured: Gemini API key is missing");
  }

  const input = text.trim();
  if (!input) {
    throw new Error("TTS input text is empty");
  }

  const { model, voice, timeoutMs, signal } = options;
  const result = usesGeminiInteractionsApi(model)
    ? await synthesizeWithGeminiInteractions(input, model, voice, timeoutMs, signal, apiKey)
    : await synthesizeWithGemini(input, model, voice, timeoutMs, signal, apiKey);

  return result.buffer;
}

/**
 * Returns true for raw PCM MIME types such as `audio/L16;codec=pcm;rate=24000`.
 */
function isPcmMimeType(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase();
  return normalized.startsWith("audio/l16") || normalized.includes("pcm");
}

function parseSampleRate(mimeType: string): number {
  const match = /rate=(\d+)/i.exec(mimeType);
  return match ? Number(match[1]) : GEMINI_DEFAULT_SAMPLE_RATE;
}

export { pcmToWav };

/* -------------------------------------------------------------------------- */
/* Google Cloud Text-to-Speech (WaveNet, Neural2, Chirp 3 HD)                  */
/* -------------------------------------------------------------------------- */

async function synthesizeWithGcloud(input: string): Promise<TtsResult> {
  const apiUrl = config.tts.gcloudApiUrl || GCLOUD_DEFAULT_API_URL;
  const url = `${apiUrl}/text:synthesize`;

  logger.debug(
    `[TTS] Google Cloud speech synthesis: url=${url}, voice=${config.tts.gcloudVoice}, language=${config.tts.gcloudLanguageCode}, chars=${input.length}`,
  );

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": config.tts.gcloudApiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        input: { text: input },
        voice: {
          languageCode: config.tts.gcloudLanguageCode,
          name: config.tts.gcloudVoice,
        },
        audioConfig: {
          audioEncoding: "MP3",
        },
      }),
    },
    async (response) => {
      if (!response.ok) {
        const providerMessage = await readErrorBody(response);
        throw new TtsProviderError(
          `Google Cloud TTS API returned HTTP ${response.status}: ${providerMessage}`,
          response.status,
          providerMessage,
        );
      }

      const data = (await response.json()) as { audioContent?: string };

      if (!data.audioContent) {
        throw new Error("Google Cloud TTS API response does not contain audio content");
      }

      const buffer = Buffer.from(data.audioContent, "base64");

      if (buffer.length === 0) {
        throw new Error("Google Cloud TTS API returned an empty audio response");
      }

      logger.debug(`[TTS] Google Cloud generated speech audio: ${buffer.length} bytes`);

      return {
        buffer,
        filename: "assistant-reply.mp3",
        mimeType: "audio/mpeg",
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Local Piper service (tts-local/piper_server.py)                             */
/* -------------------------------------------------------------------------- */

async function synthesizeWithPiper(input: string): Promise<TtsResult> {
  await ensurePiperService();

  try {
    return await requestPiperSpeech(input);
  } catch (error) {
    // The on-demand service may have exited on idle right after the health check.
    if (!isPiperAutostartEnabled() || error instanceof TtsProviderError) {
      throw error;
    }

    logger.warn("[TTS] Piper request failed, restarting the service and retrying once", error);
    await ensurePiperService();
    return requestPiperSpeech(input);
  }
}

async function requestPiperSpeech(input: string): Promise<TtsResult> {
  const url = `${config.tts.piperApiUrl.replace(/\/+$/, "")}/synthesize`;
  const voice = getEffectivePiperVoice();

  logger.debug(`[TTS] Piper speech synthesis: url=${url}, voice=${voice}, chars=${input.length}`);

  return fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: input, voice }),
    },
    async (response) => {
      if (!response.ok) {
        const providerMessage = await readErrorBody(response);
        throw new TtsProviderError(
          `Piper TTS service returned HTTP ${response.status}: ${providerMessage}`,
          response.status,
          providerMessage,
        );
      }

      const buffer = Buffer.from(await response.arrayBuffer());

      if (buffer.length === 0) {
        throw new Error("Piper TTS service returned an empty audio response");
      }

      logger.debug(`[TTS] Piper generated speech audio: ${buffer.length} bytes`);

      return {
        buffer,
        filename: "assistant-reply.wav",
        mimeType: "audio/wav",
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Performs the request and runs `readResponse` while the abort timer is still
 * active, so slow response bodies are also bounded by the timeout.
 */
async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit,
  readResponse: (response: Response) => Promise<T>,
  timeoutMs = TTS_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => {
    controller.abort(signal?.reason);
  };
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      throw signal.reason ?? new Error("Aborted");
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return await readResponse(response);
  } catch (err) {
    if (signal?.aborted) {
      throw signal.reason ?? err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(`TTS request timed out after ${timeoutMs}ms`);
    }

    throw err;
  } finally {
    clearTimeout(timeout);
    if (signal) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

async function readErrorBody(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");

  if (!body) {
    return response.statusText;
  }

  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Not JSON - return the raw body below
  }

  return body || response.statusText;
}
