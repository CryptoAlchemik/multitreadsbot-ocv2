import { describe, expect, it } from "vitest";
import { de } from "../../src/i18n/de.js";
import { en, type I18nKey } from "../../src/i18n/en.js";
import { es } from "../../src/i18n/es.js";
import { fr } from "../../src/i18n/fr.js";
import { ru } from "../../src/i18n/ru.js";
import { zh } from "../../src/i18n/zh.js";

const LOCALES = { de, es, fr, ru, zh } as const;
const DOWNLOAD_KEYS: I18nKey[] = [
  "stt.model.state.installed",
  "stt.model.state.not_installed",
  "stt.model.state.downloading",
  "stt.model.state.unknown",
  "stt.model.state.unavailable",
  "stt.model.state.download_failed",
  "stt.model.explain_unknown",
  "stt.model.explain_unavailable",
  "stt.model.explain_no_download",
  "stt.model.button.download",
  "stt.model.button.retry_download",
  "stt.model.button.prewarm_active",
  "stt.model.idle_pending_note",
  "stt.model.download_done",
  "stt.model.download_timeout",
  "stt.model.download_gone",
  "stt.model.download_running",
  "stt.model.not_installed_for_transcribe",
  "stt.model.installed_unknown",
  "stt.google.button.mode",
  "stt.google.status_no_key",
  "stt.google.status_ready",
  "stt.google.status_cooled",
  "stt.google.privacyNote",
  "stt.google.noKey",
  "stt.google.rateLimited",
  "stt.google.tooLong",
  "stt.google.badInput",
  "stt.google.timeout",
  "stt.google.failed",
  "stt.local.unreachable",
  "stt.local.timeout",
  "stt.local.unauthorized",
  "stt.local.rateLimited",
  "stt.local.tooLarge",
  "stt.local.rejected",
  "stt.local.bodyParse",
  "stt.local.serverError",
  "stt.local.failed",
  "trans.youtube.error.botCheck",
  "trans.youtube.error.ageRestricted",
  "trans.youtube.error.privateOrUnavailable",
  "trans.youtube.error.geoBlocked",
  "trans.youtube.error.rateLimited",
  "trans.youtube.error.network",
  "trans.youtube.error.proxiesExhausted",
  "trans.youtube.error.proxyConfig",
  "transcribe.download_timeout",
  "transcribe.queued",
  "transcribe.chunk_progress",
  "transcribe.chunk_failed",
  "transcribe.job.button.status",
  "transcribe.job.button.retry",
  "transcribe.job.status",
  "transcribe.job.state.running",
  "transcribe.job.state.failed",
  "transcribe.job.state.interrupted",
  "transcribe.job.state.done",
  "transcribe.job.unknown",
  "transcribe.job.already_running",
  "transcribe.job.status_done",
  "transcribe.job.source_missing",
  "transcribe.job.retry_started",
  "transcribe.job.resume_failed",
];

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("whisper_model download locale parity", () => {
  it("defines every download state string in each locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of DOWNLOAD_KEYS) {
        expect(dictionary[key], `${code} ${key}`).toBeTruthy();
        expect(dictionary[key].trim(), `${code} ${key}`).not.toBe("");
      }
    }
  });

  it("keeps the same placeholders as English in every locale", () => {
    for (const [code, dictionary] of Object.entries(LOCALES)) {
      for (const key of DOWNLOAD_KEYS) {
        expect(placeholders(dictionary[key]), `${code} ${key}`).toEqual(placeholders(en[key]));
      }
    }
  });
});
