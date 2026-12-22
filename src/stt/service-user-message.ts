import { t } from "../i18n/index.js";
import type { I18nKey } from "../i18n/en.js";
import { googleSttUserMessage } from "./google-user-message.js";
import { SttServiceError, type SttServiceErrorKind } from "./service-error.js";

const MESSAGE_KEY: Record<SttServiceErrorKind, I18nKey> = {
  unreachable: "stt.local.unreachable",
  timeout: "stt.local.timeout",
  unauthorized: "stt.local.unauthorized",
  rateLimited: "stt.local.rateLimited",
  tooLarge: "stt.local.tooLarge",
  rejected: "stt.local.rejected",
  bodyParse: "stt.local.bodyParse",
  serverError: "stt.local.serverError",
  failed: "stt.local.failed",
};

/**
 * Returns the localized message for a typed local STT failure. Raw service text is never
 * returned; undefined means the error is not a local STT service error.
 */
export function sttServiceUserMessage(error: unknown): string | undefined {
  if (!(error instanceof SttServiceError)) {
    return undefined;
  }
  return t(MESSAGE_KEY[error.kind]);
}

/** Localized message for any typed STT failure (Google or local service), else undefined. */
export function sttUserMessage(error: unknown): string | undefined {
  return googleSttUserMessage(error) ?? sttServiceUserMessage(error);
}
