import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { de, es, fr, ru, zh } as const;
const TTS_KEY_KEYS = [
  "tts.card.gemini_key",
  "tts.card.button.choose_key",
  "tts.key.missing",
  "tts.key.catalog_unavailable",
  "tts.key.store_unavailable",
  "tts.key.choose_button",
  "tts.key.retry_button",
  "tts.key.cooling_error_exact",
  "tts.key.cooling_error_estimated",
  "tts.key.selected",
  "tts.retry.expired",
  "tts.retry.unauthorized",
  "tts.retry.already_claimed",
  "tts.retry.route_stale",
  "tts.retry.route_transferred",
  "tts.retry.limits_exceeded",
] as const;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("TTS key pool locale parity", () => {
  it("defines every TTS key and retry string in each locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of TTS_KEY_KEYS) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(String(dictionary[key as keyof typeof dictionary]).trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("keeps the same placeholders as English in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of TTS_KEY_KEYS) {
        const expected = placeholders(en[key as keyof typeof en]);
        const actual = placeholders(dictionary[key as keyof typeof dictionary]);
        expect(actual, `${code} ${key}`).toEqual(expected);
      }
    }
  });
});
