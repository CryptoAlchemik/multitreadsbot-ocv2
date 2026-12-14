export type GoogleTranslateMode = "free" | "key";

export interface GoogleTranslateSettings {
  readonly mode: GoogleTranslateMode;
  readonly apiKey: string;
}

/** Unknown mode values fall back to free; key mode without a key is a startup error. */
export function resolveGoogleTranslateSettings(
  env: NodeJS.ProcessEnv,
  envFilePath: string,
): GoogleTranslateSettings {
  const mode: GoogleTranslateMode =
    (env.GOOGLE_TRANSLATE_MODE ?? "").trim().toLowerCase() === "key" ? "key" : "free";
  const apiKey = (env.GOOGLE_TRANSLATE_API_KEY ?? "").trim();
  if (mode === "key" && !apiKey) {
    throw new Error(
      `Missing required environment variable: GOOGLE_TRANSLATE_API_KEY (required when GOOGLE_TRANSLATE_MODE=key, expected in ${envFilePath})`,
    );
  }
  return { mode, apiKey };
}
