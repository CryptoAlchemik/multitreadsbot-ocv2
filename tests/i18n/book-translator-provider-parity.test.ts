import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { en, ru, de, es, fr, zh } as const;
const KEYS = [
  "book.button.translator_model",
  "book.button.translator_google_free",
  "book.button.translator_google_key",
  "book.button.translator_pick_model",
  "book.menu.title",
] as const;

describe("book translator provider locale keys", () => {
  it("defines every provider key with non-empty text in every locale that holds book.menu keys", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      expect(dictionary, `${code} must hold book.menu.title`).toHaveProperty("book.menu.title");
      for (const key of KEYS) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(String(dictionary[key as keyof typeof dictionary]).trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("localizes the provider labels instead of copying English into ru", () => {
    expect(ru["book.button.translator_model"]).not.toBe(en["book.button.translator_model"]);
    expect(ru["book.menu.title"]).not.toContain("модель и голос");
  });

  it("keeps the title placeholders in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      expect(dictionary["book.menu.title"], code).toContain("{title}");
      expect(dictionary["book.menu.title"], code).toContain("{count}");
    }
  });
});
