import { describe, expect, it } from "vitest";
import { redactErrorForLog } from "../../src/utils/log-redact.js";

// Fake secrets only. These values are invented test strings, never real keys.
const FAKE_KEY = "FAKE-KEY-0123456789";

describe("L2 raw error logging is redacted (unit)", () => {
  it("drops the message and stack, keeping only the error name and HTTP status", () => {
    const err = Object.assign(new Error(`request to https://cliproxy.test/v0?key=${FAKE_KEY} failed`), {
      name: "FetchError",
      status: 503,
    });
    const logged = JSON.stringify(redactErrorForLog(err));
    expect(logged).not.toContain(FAKE_KEY);
    expect(logged).not.toContain("cliproxy.test");
    expect(logged).toContain("FetchError");
    expect(logged).toContain("503");
  });

  it("never returns a stack for an Error", () => {
    const err = new Error(`bearer ${FAKE_KEY}`);
    const logged = JSON.stringify(redactErrorForLog(err));
    expect(logged).not.toContain("at ");
    expect(logged).not.toContain(FAKE_KEY);
  });

  it("non-Error values are reduced to a type label, not their text", () => {
    expect(redactErrorForLog(`token=${FAKE_KEY}`)).toBe("string");
    expect(redactErrorForLog(undefined)).toBe("unknown");
  });
});
