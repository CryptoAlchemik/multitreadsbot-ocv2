import { t } from "../i18n/index.js";
import type { I18nKey } from "../i18n/en.js";
import { SttGoogleError, type SttGoogleErrorKind } from "./google-client.js";

const MESSAGE_KEY: Record<SttGoogleErrorKind, I18nKey> = {
  noKey: "stt.google.noKey",
  rateLimited: "stt.google.rateLimited",
  tooLong: "stt.google.tooLong",
  badInput: "stt.google.badInput",
  timeout: "stt.google.timeout",
  failed: "stt.google.failed",
};

/**
 * Returns the localized message for a typed Google STT failure. Raw provider text is
 * never returned; undefined means the error is not a Google STT error.
 */
export function googleSttUserMessage(error: unknown): string | undefined {
  if (!(error instanceof SttGoogleError)) {
    return undefined;
  }
  return t(MESSAGE_KEY[error.kind]);
}
