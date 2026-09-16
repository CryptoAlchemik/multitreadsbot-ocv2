import { config } from "../config.js";
import { logger } from "../utils/logger.js";

const TTS_REQUEST_TIMEOUT_MS = 60_000;

export interface TtsResult {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

const GEMINI_DEFAULT_API_URL = "https://generativelanguage.googleapis.com/v1beta";
const GCLOUD_DEFAULT_API_URL = "https://textspeech.googleapis.com/v1";

/**
 * Returns true if the active TTS provider has its credentials configured.
 *
 * - openai: TTS_API_URL + TTS_API_KEY (OpenAI-compatible `/audio/speech`)
 * - gemini: TTS_GEMINI_API_KEY (Google Gemini Developer API `:generateContent`)
 * - gcloud: TTS_GCLOUD_API_KEY (Google Cloud Text-to-Speech `text:synthesize`)
 */
export function isTtsConfigured(): boolean {
  switch (config.tts.provider) {
    case "gemini":
      return Boolean(config.tts.geminiApiKey);
    case "gcloud":
      return Boolean(config.tts.gcloudApiKey);
    case "openai":
    default:
      return Boolean(config.tts.apiUrl && config.tts.apiKey);
  }
}

/**
 * Synthesizes speech for the given text using the configured TTS provider.
 *
 * @param text - Text to speak
 * @returns Audio buffer plus a Telegram-friendly filename and MIME type
 * @throws Error if TTS is not configured, the request fails, or the response is invalid
 */
export async function synthesizeSpeech(text: string): Promise<TtsResult> {
  if (!isTtsConfigured()) {
    throw new Error("TTS is not configured: set TTS provider credentials");
  }

  const input = text.trim();
  if (!input) {
    throw new Error("TTS input text is empty");
  }

  switch (config.tts.provider) {
    case "gemini":
      return synthesizeWithGemini(input);
    case "gcloud":
      return synthesizeWithGcloud(input);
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

  const response = await fetchWithTimeout(url, {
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
  });

  if (!response.ok) {
    throw new Error(
      `TTS API returned HTTP ${response.status}: ${await readErrorBody(response)}`,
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
}

/* -------------------------------------------------------------------------- */
/* Google Gemini Developer API (gemini-2.5-flash-preview-tts)                  */
/* -------------------------------------------------------------------------- */

async function synthesizeWithGemini(input: string): Promise<TtsResult> {
  const model = config.tts.geminiModel;
  const apiUrl = config.tts.geminiApiUrl || GEMINI_DEFAULT_API_URL;
  const url = `${apiUrl}/models/${model}:generateContent`;

  // Gemini TTS models require an explicit prompt instruction to read the text
  // aloud, avoiding 400 Bad Request ("Model tried to generate text...").
  const promptText = input.toLowerCase().startsWith("read") ? input : `Read out loud: ${input}`;

  logger.debug(
    `[TTS] Gemini speech synthesis: url=${url}, model=${model}, voice=${config.tts.geminiVoice}, chars=${input.length}`,
  );

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": config.tts.geminiApiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: config.tts.geminiVoice },
          },
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Gemini TTS API returned HTTP ${response.status}: ${await readErrorBody(response)}`,
    );
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };

  const audioPart = data.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data,
  );

  if (!audioPart?.inlineData?.data) {
    throw new Error("Gemini TTS API response does not contain audio data");
  }

  const buffer = Buffer.from(audioPart.inlineData.data, "base64");
  const mimeType = audioPart.inlineData.mimeType || "audio/mpeg";

  if (buffer.length === 0) {
    throw new Error("Gemini TTS API returned an empty audio response");
  }

  logger.debug(`[TTS] Gemini generated speech audio: ${buffer.length} bytes, ${mimeType}`);

  return {
    buffer,
    filename: mimeType === "audio/mpeg" ? "assistant-reply.mp3" : "assistant-reply.audio",
    mimeType,
  };
}

/* -------------------------------------------------------------------------- */
/* Google Cloud Text-to-Speech (WaveNet, Neural2, Chirp 3 HD)                  */
/* -------------------------------------------------------------------------- */

async function synthesizeWithGcloud(input: string): Promise<TtsResult> {
  const apiUrl = config.tts.gcloudApiUrl || GCLOUD_DEFAULT_API_URL;
  const url = `${apiUrl}/text:synthesize`;

  logger.debug(
    `[TTS] Google Cloud speech synthesis: url=${url}, voice=${config.tts.gcloudVoice}, language=${config.tts.gcloudLanguageCode}, chars=${input.length}`,
  );

  const response = await fetchWithTimeout(url, {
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
  });

  if (!response.ok) {
    throw new Error(
      `Google Cloud TTS API returned HTTP ${response.status}: ${await readErrorBody(response)}`,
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
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TTS_REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(`TTS request timed out after ${TTS_REQUEST_TIMEOUT_MS}ms`);
    }

    throw err;
  } finally {
    clearTimeout(timeout);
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