import { config } from "../config.js";
import { getTtsSelection, type TtsProviderId } from "../settings/manager.js";

export const GEMINI_TTS_MODELS: readonly string[] = [
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
  "gemini-2.5-pro-preview-tts",
];

export const GEMINI_TTS_VOICES: readonly string[] = [
  "Kore",
  "Puck",
  "Charon",
  "Zephyr",
  "Aoede",
  "Fenrir",
  "Leda",
  "Orus",
];

export const PIPER_FALLBACK_VOICES: readonly string[] = [
  "ru_RU-irina-medium",
  "ru_RU-denis-medium",
  "ru_RU-dmitri-medium",
  "ru_RU-ruslan-medium",
];

/** Gemini 3.x TTS models are served by the Interactions API, older ones by `generateContent`. */
export function usesGeminiInteractionsApi(model: string): boolean {
  return /^gemini-3/i.test(model);
}

export function isProviderConfigured(provider: TtsProviderId): boolean {
  switch (provider) {
    case "gemini":
      return Boolean(config.tts.geminiApiKey);
    case "gcloud":
      return Boolean(config.tts.gcloudApiKey);
    case "piper":
      return Boolean(config.tts.piperApiUrl);
    case "openai":
      return Boolean(config.tts.apiUrl && config.tts.apiKey);
  }
}

/** Provider chosen in the wizard if it is still configured, otherwise the env default. */
export function getEffectiveTtsProvider(): TtsProviderId {
  const selected = getTtsSelection().provider;
  return selected && isProviderConfigured(selected) ? selected : config.tts.provider;
}

export function getEffectiveGeminiModel(): string {
  return getTtsSelection().geminiModel ?? config.tts.geminiModel;
}

export function getEffectiveGeminiVoice(): string {
  return getTtsSelection().geminiVoice ?? config.tts.geminiVoice;
}

export function getEffectivePiperVoice(): string {
  return getTtsSelection().piperVoice ?? config.tts.piperVoice;
}

/** Returns the voices the Piper service reports, or the known Russian set when it is unreachable. */
export async function listPiperVoices(): Promise<string[]> {
  try {
    const response = await fetch(`${config.tts.piperApiUrl.replace(/\/+$/, "")}/voices`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (response.ok) {
      const data = (await response.json()) as { voices?: unknown };
      if (Array.isArray(data.voices)) {
        const voices = data.voices.filter((v): v is string => typeof v === "string");
        if (voices.length > 0) {
          return voices;
        }
      }
    }
  } catch {
    // Service not running - fall back to the known voices.
  }

  return [...PIPER_FALLBACK_VOICES];
}
