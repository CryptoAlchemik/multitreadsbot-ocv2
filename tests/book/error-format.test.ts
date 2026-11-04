import { describe, it, expect } from "vitest";
import { t } from "../../src/i18n/index.js";
import { TtsProviderError } from "../../src/tts/client.js";
import { BookSynthesisError } from "../../src/book/synth-validate.js";
import { BookParseError } from "../../src/book/parse/index.js";
import {
  describeBookError,
  formatBookError,
  sanitizeErrorDetail,
} from "../../src/book/error-format.js";

const translate = (key: Parameters<typeof t>[0], params?: Parameters<typeof t>[1]) =>
  t(key, params, "en");

describe("sanitizeErrorDetail", () => {
  it("keeps only the first line and collapses whitespace", () => {
    expect(sanitizeErrorDetail("  first   line\nsecond line\n\tthird")).toBe("first line");
  });

  it("redacts URL credentials and key/token query parameters", () => {
    const raw =
      "Request failed: https://user:pw@example.com/a?key=AIzaSyD-1234567890abcdefghijk&alt=json";
    const out = sanitizeErrorDetail(raw);
    expect(out).not.toContain("AIzaSy");
    expect(out).not.toContain("user:pw");
    expect(out).toContain("key=***");
  });

  it("redacts Telegram bot tokens, bearer values and API keys", () => {
    const token = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw";
    const out = sanitizeErrorDetail(
      `bad ${token} Bearer abc.def-ghi AIzaSyD-1234567890abcdefghijk sk-abcdefghijklmnop12`,
    );
    expect(out).not.toContain(token);
    expect(out).not.toContain("abc.def-ghi");
    expect(out).not.toContain("AIzaSy");
    expect(out).not.toContain("sk-abcdefghijklmnop12");
  });

  it("caps the length at 300 code points", () => {
    const out = sanitizeErrorDetail("я".repeat(500));
    expect(Array.from(out)).toHaveLength(300);
    expect(out.endsWith("…")).toBe(true);
  });

  it("never returns a stack trace", () => {
    const err = new Error("boom\n    at foo (/app/x.js:1:2)");
    const out = sanitizeErrorDetail(err.message);
    expect(out).toBe("boom");
  });
});

describe("describeBookError / formatBookError", () => {
  it("labels a rate limit with its HTTP status and retry delay", () => {
    const cause = new TtsProviderError("quota", 429, undefined, 17);
    const err = new BookSynthesisError("TTS provider rate limit exhausted", "RATE_LIMIT", undefined, cause);
    const info = describeBookError(err);
    expect(info.label).toBe("RATE_LIMIT (HTTP 429)");
    expect(info.retryAfterSec).toBe(17);
    expect(formatBookError(translate, err)).toContain("Error: RATE_LIMIT (HTTP 429)");
  });

  it("labels a truncated chapter by its code", () => {
    const err = new BookSynthesisError("Audio truncated: got 1.0s", "TRUNCATED");
    expect(formatBookError(translate, err)).toMatch(/Error: TRUNCATED\nDetails: Audio truncated/);
  });

  it("labels a timeout and an invalid-audio error", () => {
    expect(describeBookError(new BookSynthesisError("x", "TIMEOUT")).label).toBe("TIMEOUT");
    expect(describeBookError(new BookSynthesisError("x", "INVALID_AUDIO")).label).toBe("INVALID_AUDIO");
  });

  it("labels a size error", () => {
    expect(describeBookError(new BookSynthesisError("too big", "SIZE_EXCEEDED")).label).toBe(
      "SIZE_EXCEEDED",
    );
  });

  it("labels a failed Telegram send with its HTTP error code and grammy description", () => {
    const grammyLike = Object.assign(new Error("Call to 'sendAudio' failed"), {
      error_code: 400,
      description: "Bad Request: wrong file identifier",
    });
    const err = new BookSynthesisError("Telegram send failed", "TELEGRAM_SEND", undefined, grammyLike);
    const out = formatBookError(translate, err);
    expect(out).toContain("Error: TELEGRAM_SEND (HTTP 400)");
    expect(out).toContain("Details: Bad Request: wrong file identifier");
  });

  it("labels a client-side Telegram send failure", () => {
    const err = new BookSynthesisError("x", "TELEGRAM_SEND", undefined, new Error("File paths cannot contain newline"));
    expect(describeBookError(err).label).toBe("TELEGRAM_SEND (client-side)");
  });

  it("labels download and parse failures", () => {
    expect(describeBookError(new BookSynthesisError("x", "DOWNLOAD_FAILED")).label).toBe(
      "DOWNLOAD_FAILED",
    );
    const parseErr = new BookParseError("PARSE_FAILED", "Missing FictionBook root element");
    expect(describeBookError(parseErr).label).toBe("PARSE_FAILED");
    expect(formatBookError(translate, parseErr)).toContain("Missing FictionBook root element");
  });

  it("labels empty and unsupported books", () => {
    expect(describeBookError(new BookParseError("EMPTY_BOOK", "x")).label).toBe("EMPTY_BOOK");
    expect(describeBookError(new BookParseError("UNSUPPORTED_FORMAT", "x")).label).toBe(
      "UNSUPPORTED_FORMAT",
    );
  });

  it("uses the error class name for an unknown Error and keeps only its message", () => {
    const err = new TypeError("cannot read x\n    at stack (file.js:1:1)");
    const out = formatBookError(translate, err);
    expect(out).toContain("Error: TypeError");
    expect(out).toContain("Details: cannot read x");
    expect(out).not.toContain("at stack");
  });

  it("does not expose stack traces or secrets in the user text", () => {
    const err = new Error("fetch https://x.test/?token=SECRETVALUE123 failed\n    at a (b.js:1:1)");
    const out = formatBookError(translate, err);
    expect(out).not.toContain("SECRETVALUE123");
    expect(out).not.toContain("at a (");
  });

  it("appends a localized retry-after note to the detail", () => {
    const cause = new TtsProviderError("quota", 429, undefined, 17);
    const err = new BookSynthesisError("x", "RATE_LIMIT", undefined, cause);
    expect(formatBookError(translate, err)).toContain("(retry in 17 s)");
  });
});
