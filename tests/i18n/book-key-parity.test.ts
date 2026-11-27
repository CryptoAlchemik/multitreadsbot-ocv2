import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { de, es, fr, ru, zh } as const;
const KEY_PREFIX = "book.key.";
const EXTRA_KEYS = ["book.button.keys", "book.button.back", "book.error.sentence_key", "book.button.resend_chapters", "book.merge.sent", "book.merge.failed", "book.merge.unavailable", "book.merge.too_large", "book.merge.ambiguous", "book.merge.busy"] as const;
const TRANSLATION_KEYS = Object.keys(en).filter((key) => key.startsWith("book.translation."));

function bookKeyNames(): string[] {
  return Object.keys(en).filter((key) => key.startsWith(KEY_PREFIX));
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("book key locale parity", () => {
  it("defines every book.key.* and chooser key in each locale", () => {
    const required = [...bookKeyNames(), ...EXTRA_KEYS];
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of required) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(String(dictionary[key as keyof typeof dictionary]).trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("keeps the same placeholders as English in every locale", () => {
    const required = [...bookKeyNames(), ...EXTRA_KEYS];
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of required) {
        const expected = placeholders(en[key as keyof typeof en]);
        const actual = placeholders(dictionary[key as keyof typeof dictionary]);
        expect(actual, `${code} ${key}`).toEqual(expected);
      }
    }
  });

  it("defines the final album messages with matching placeholders in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of ["book.status.album_failed", "book.status.album_checkpoint_ambiguous", "book.status.completion_checkpoint_ambiguous", "book.status.completed_checkpoint_ambiguous", "book.status.album_checkpoint_unpersisted", "book.status.completion_checkpoint_unpersisted", "book.status.skip_unavailable", "book.album_caption"] as const) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(placeholders(dictionary[key]), `${code} ${key}`).toEqual(placeholders(en[key]));
      }
    }
  });

  it("defines every translation prompt and action with matching placeholders in each locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of TRANSLATION_KEYS) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(placeholders(dictionary[key as keyof typeof dictionary]), `${code} ${key}`).toEqual(placeholders(en[key as keyof typeof en]));
      }
    }
  });
});
