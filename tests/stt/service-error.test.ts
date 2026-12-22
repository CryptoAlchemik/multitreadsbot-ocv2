import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { SttGoogleError } from "../../src/stt/google-client.js";
import {
  SttServiceError,
  classifyFetchFailure,
  kindForHttpStatus,
} from "../../src/stt/service-error.js";
import { sttUserMessage } from "../../src/stt/service-user-message.js";
import { t } from "../../src/i18n/index.js";

function fetchFailed(code?: string): TypeError {
  return new TypeError("fetch failed", { cause: code ? Object.assign(new Error("x"), { code }) : undefined });
}

describe("kindForHttpStatus", () => {
  it.each([
    [401, "", "unauthorized"],
    [403, "", "unauthorized"],
    [429, "", "rateLimited"],
    [413, "", "tooLarge"],
    [408, "", "timeout"],
    [504, "", "timeout"],
    [400, "bad", "rejected"],
    [415, "", "rejected"],
    [422, "", "rejected"],
    [400, '{"detail":"There was an error parsing the body"}', "bodyParse"],
    [500, "", "serverError"],
    [502, "", "serverError"],
    [404, "", "failed"],
  ] as const)("maps HTTP %i %s to %s", (status, body, kind) => {
    expect(kindForHttpStatus(status, body)).toBe(kind);
  });
});

describe("classifyFetchFailure", () => {
  it.each([
    ["UND_ERR_HEADERS_TIMEOUT", "timeout"],
    ["UND_ERR_BODY_TIMEOUT", "timeout"],
    ["ECONNREFUSED", "unreachable"],
    ["ENOTFOUND", "unreachable"],
    ["UND_ERR_SOCKET", "unreachable"],
    ["SOMETHING_ELSE", "failed"],
  ] as const)("classifies cause code %s as %s", (code, kind) => {
    const result = classifyFetchFailure(fetchFailed(code));

    expect(result).toBeInstanceOf(SttServiceError);
    expect(result?.kind).toBe(kind);
    expect(result?.message).toContain(code);
  });

  it("classifies a fetch failure without a cause as failed", () => {
    expect(classifyFetchFailure(fetchFailed())?.kind).toBe("failed");
  });

  it("ignores errors that are not undici fetch failures", () => {
    expect(classifyFetchFailure(new Error("fetch failed"))).toBeUndefined();
    expect(classifyFetchFailure(new TypeError("other"))).toBeUndefined();
  });
});

describe("sttUserMessage", () => {
  it.each([
    ["unreachable", "stt.local.unreachable"],
    ["timeout", "stt.local.timeout"],
    ["unauthorized", "stt.local.unauthorized"],
    ["rateLimited", "stt.local.rateLimited"],
    ["tooLarge", "stt.local.tooLarge"],
    ["rejected", "stt.local.rejected"],
    ["bodyParse", "stt.local.bodyParse"],
    ["serverError", "stt.local.serverError"],
    ["failed", "stt.local.failed"],
  ] as const)("maps %s to its localized message", (kind, key) => {
    const error = new SttServiceError(kind, "STT API returned HTTP 500: secret-body", 500);

    expect(sttUserMessage(error)).toBe(t(key));
    expect(sttUserMessage(error)).not.toContain("secret");
  });

  it("still translates Google STT errors", () => {
    expect(sttUserMessage(new SttGoogleError("rateLimited", "raw"))).toBe(t("stt.google.rateLimited"));
  });

  it("returns undefined for untyped errors", () => {
    expect(sttUserMessage(new Error("STT API returned HTTP 500"))).toBeUndefined();
  });
});
