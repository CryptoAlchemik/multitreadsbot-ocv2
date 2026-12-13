import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { en, de, es, fr, ru, zh } as const;
const KEYS = [
  "offline_queue.alert_thread",
  "offline_queue.alert_general",
  "offline_queue.recovered_question",
  "offline_queue.question_item",
  "offline_queue.question_more",
  "offline_queue.btn_send",
  "offline_queue.btn_discard",
  "offline_queue.result_sent",
  "offline_queue.result_discarded",
  "offline_queue.already_handled",
  "offline_queue.not_saved_too_long",
  "offline_queue.not_saved_thread_full",
  "offline_queue.not_saved_queue_full",
  "offline_queue.not_saved_persist_failed",
  "offline_queue.media_not_saved",
  "offline_queue.expired",
  "offline_queue.resend_interrupted",
  "offline_queue.wrong_chat",
] as const;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("offline queue locale parity", () => {
  it("defines every offline_queue key in all six locales", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of KEYS) {
        expect(dictionary, `${code} is missing ${key}`).toHaveProperty(key);
        expect(String(dictionary[key as keyof typeof dictionary]).trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("keeps the same placeholders as English in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of KEYS) {
        const expected = placeholders(String(en[key as keyof typeof en]));
        const actual = placeholders(String(dictionary[key as keyof typeof dictionary]));
        expect(actual, `${code} ${key}`).toEqual(expected);
      }
    }
  });
});
