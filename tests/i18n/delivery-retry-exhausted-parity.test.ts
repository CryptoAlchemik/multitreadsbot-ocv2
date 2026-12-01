import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { de, es, fr, ru, zh } as const;
const KEY = "delivery.retry_exhausted";

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("delivery retry exhaustion locale parity", () => {
  it("defines a non-empty retry exhaustion notice in English and every other locale", () => {
    expect(en).toHaveProperty(KEY);
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      expect(dictionary, `${code} is missing ${KEY}`).toHaveProperty(KEY);
      expect(String(dictionary[KEY as keyof typeof dictionary]).trim(), `${code} ${KEY}`).not.toBe("");
    }
  });

  it("keeps the same placeholders as English in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      expect(placeholders(dictionary[KEY as keyof typeof dictionary]), `${code} ${KEY}`).toEqual(placeholders(en[KEY]));
    }
  });
});
