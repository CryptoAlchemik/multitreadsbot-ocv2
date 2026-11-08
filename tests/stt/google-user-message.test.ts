import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { SttGoogleError } from "../../src/stt/google-client.js";
import { googleSttUserMessage } from "../../src/stt/google-user-message.js";
import { t } from "../../src/i18n/index.js";

describe("googleSttUserMessage", () => {
  it.each([
    ["noKey", "stt.google.noKey"],
    ["rateLimited", "stt.google.rateLimited"],
    ["tooLong", "stt.google.tooLong"],
    ["badInput", "stt.google.badInput"],
    ["timeout", "stt.google.timeout"],
    ["failed", "stt.google.failed"],
  ] as const)("maps %s to its localized message", (kind, key) => {
    const error = new SttGoogleError(kind, "raw provider detail sk-secret-value");

    expect(googleSttUserMessage(error)).toBe(t(key));
  });

  it("never echoes the raw provider message", () => {
    const error = new SttGoogleError("failed", "Google STT API returned HTTP 500 body=secret");

    expect(googleSttUserMessage(error)).not.toContain("secret");
  });

  it("returns undefined for errors that are not Google STT errors", () => {
    expect(googleSttUserMessage(new Error("STT API returned HTTP 500"))).toBeUndefined();
  });
});
