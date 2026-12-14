import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { en, ru, de, es, fr, zh } as const;
const KEYS = [
  "book.artifact.group_title",
  "book.artifact.label",
  "book.artifact.label_page",
  "book.artifact.kind.figure",
  "book.artifact.kind.chart",
  "book.artifact.kind.table",
  "book.artifact.text_only",
] as const;

describe("book artifact locale keys", () => {
  it("defines every artifact key with non-empty text in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of KEYS) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(String(dictionary[key as keyof typeof dictionary]).trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("localizes the labels instead of copying English", () => {
    for (const code of ["ru", "de", "es", "fr", "zh"] as const) {
      expect(LOCALES[code]["book.artifact.label" as keyof typeof en], code).not.toBe(en["book.artifact.label" as keyof typeof en]);
    }
  });

  it("keeps the placeholders in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      const get = (key: string): string => String(dictionary[key as keyof typeof dictionary]);
      expect(get("book.artifact.label"), code).toMatch(/\{chapter\}.*|.*\{chapter\}/);
      for (const placeholder of ["{page}", "{kind}"]) {
        expect(get("book.artifact.label"), code).toContain(placeholder);
        expect(get("book.artifact.label_page"), code).toContain(placeholder);
      }
      expect(get("book.artifact.group_title"), code).toContain("{count}");
    }
  });
});
