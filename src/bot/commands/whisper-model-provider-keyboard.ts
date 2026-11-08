import { InlineKeyboard } from "grammy";
import { t } from "../../i18n/index.js";
import { GOOGLE_STT_MAX_SECONDS } from "../../stt/google-client.js";
import {
  GOOGLE_STT_MODELS,
  GOOGLE_STT_MODES,
  isGoogleSttMode,
  isGoogleSttModel,
} from "../../stt/google-selection.js";
import type { SttSettings } from "../../stt/model.js";

export const WHISPER_PROVIDER_CALLBACK = {
  LOCAL: "wm:provider:local",
  GOOGLE: "wm:provider:google",
  GOOGLE_MODEL_PREFIX: "wm:gmodel:",
  MODE_PREFIX: "wm:mode:",
} as const;

/** Approximate paid input price for gemini-3.5-transcribe, USD per audio minute. */
const GOOGLE_APPROX_USD_PER_MINUTE = 0.003;

/** Provider switch plus, for google only, the model and mode rows. */
export function buildProviderKeyboard(settings: SttSettings): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text(
      settings.provider === "local" ? "✅ Local" : "Local",
      WHISPER_PROVIDER_CALLBACK.LOCAL,
    )
    .text(
      settings.provider === "google" ? "✅ Google" : "Google",
      WHISPER_PROVIDER_CALLBACK.GOOGLE,
    )
    .row();
  if (settings.provider !== "google") {
    return keyboard;
  }
  for (const model of GOOGLE_STT_MODELS) {
    const label = model === settings.google.model ? `✅ ${model}` : model;
    keyboard.text(label, `${WHISPER_PROVIDER_CALLBACK.GOOGLE_MODEL_PREFIX}${model}`);
  }
  keyboard.row();
  const next = GOOGLE_STT_MODES.find((mode) => mode !== settings.google.mode) ?? settings.google.mode;
  return keyboard
    .text(
      t("stt.google.button.mode", { current: settings.google.mode, next }),
      `${WHISPER_PROVIDER_CALLBACK.MODE_PREFIX}${next}`,
    )
    .row();
}

/** True for the provider, Google model and mode callbacks handled by the provider flow. */
export function isProviderCallback(data: string): boolean {
  return (
    data === WHISPER_PROVIDER_CALLBACK.LOCAL ||
    data === WHISPER_PROVIDER_CALLBACK.GOOGLE ||
    data.startsWith(WHISPER_PROVIDER_CALLBACK.GOOGLE_MODEL_PREFIX) ||
    data.startsWith(WHISPER_PROVIDER_CALLBACK.MODE_PREFIX)
  );
}

/** Returns the settings after a provider callback, or null for an unknown model or mode. */
export function applyProviderCallback(settings: SttSettings, data: string): SttSettings | null {
  if (data === WHISPER_PROVIDER_CALLBACK.LOCAL) {
    return { ...settings, provider: "local" };
  }
  if (data === WHISPER_PROVIDER_CALLBACK.GOOGLE) {
    return { ...settings, provider: "google" };
  }
  if (data.startsWith(WHISPER_PROVIDER_CALLBACK.GOOGLE_MODEL_PREFIX)) {
    const model = data.slice(WHISPER_PROVIDER_CALLBACK.GOOGLE_MODEL_PREFIX.length);
    return isGoogleSttModel(model)
      ? { ...settings, google: { ...settings.google, model } }
      : null;
  }
  const mode = data.slice(WHISPER_PROVIDER_CALLBACK.MODE_PREFIX.length);
  return isGoogleSttMode(mode) ? { ...settings, google: { ...settings.google, mode } } : null;
}

/** Privacy note and approximate price, shown when google is selected. */
export function buildGooglePrivacyNote(): string {
  return t("stt.google.privacyNote", {
    price: GOOGLE_APPROX_USD_PER_MINUTE.toFixed(3),
    maxMinutes: String(GOOGLE_STT_MAX_SECONDS / 60),
  });
}
