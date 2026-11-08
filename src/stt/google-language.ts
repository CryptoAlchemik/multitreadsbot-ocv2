/**
 * Common Whisper-style language codes mapped to the BCP-47 tags Gemini expects in
 * `transcription_config.language_codes`. Explicit regional tags are used because bare
 * codes such as `ru` are not documented as accepted.
 */
const WHISPER_TO_BCP47: Record<string, string> = {
  ar: "ar-EG",
  de: "de-DE",
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  hi: "hi-IN",
  it: "it-IT",
  ja: "ja-JP",
  ko: "ko-KR",
  nl: "nl-NL",
  pl: "pl-PL",
  pt: "pt-BR",
  ru: "ru-RU",
  tr: "tr-TR",
  uk: "uk-UA",
  zh: "zh-CN",
};

const BCP47_PATTERN = /^[a-z]{2,3}(-[A-Za-z]{4})?(-[A-Za-z]{2}|-[0-9]{3})?$/;

/**
 * Converts a configured STT language to Gemini language codes. Known short codes are
 * mapped explicitly, well-formed BCP-47 tags pass through, and anything else returns no
 * hint so that a bad value cannot fail every request.
 */
export function toGeminiLanguageCodes(language: string): string[] {
  const normalized = language.trim();
  if (!normalized) {
    return [];
  }
  const mapped = WHISPER_TO_BCP47[normalized.toLowerCase()];
  if (mapped) {
    return [mapped];
  }
  return BCP47_PATTERN.test(normalized) ? [normalized] : [];
}
