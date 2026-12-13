import { describe, expect, it } from "vitest";
import { classifyPromptSubmitError } from "../../src/opencode/prompt-submit-error.js";

describe("opencode/prompt-submit-error", () => {
  it("classifies 409 responses as busy", () => {
    const result = classifyPromptSubmitError({
      name: "APIError",
      data: {
        statusCode: 409,
        message: "Session is busy",
      },
    });

    expect(result).toBe("busy");
  });

  it("classifies not-found style messages as missing session", () => {
    const result = classifyPromptSubmitError({
      data: {
        message: "Session not found",
      },
    });

    expect(result).toBe("session_not_found");
  });

  it("classifies unknown errors as other", () => {
    const result = classifyPromptSubmitError(new Error("socket hang up"));

    expect(result).toBe("other");
  });

  describe("unavailable (network failure, 5xx, timeout, server down)", () => {
    const unavailable: Array<[string, unknown]> = [
      ["fetch failed", new TypeError("fetch failed")],
      ["ECONNREFUSED on cause", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })],
      ["ECONNRESET", Object.assign(new Error("socket reset"), { code: "ECONNRESET" })],
      ["ENOTFOUND", Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" })],
      ["EHOSTUNREACH", Object.assign(new Error("x"), { code: "EHOSTUNREACH" })],
      ["ENETUNREACH", Object.assign(new Error("x"), { code: "ENETUNREACH" })],
      ["ETIMEDOUT", Object.assign(new Error("x"), { code: "ETIMEDOUT" })],
      ["UND_ERR_SOCKET", Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" })],
      ["ClientError Transport", Object.assign(new Error("Transport"), { name: "ClientError", reason: "Transport" })],
      ["timeout", new Error("Timed out after 5000ms")],
      ["HTTP 502", { status: 502 }],
      ["HTTP 503", { data: { statusCode: 503, message: "Service Unavailable" } }],
      ["HTTP 504 in ClientError cause", { reason: "UnexpectedStatus", cause: { status: 504 } }],
    ];
    for (const [label, error] of unavailable) {
      it(`classifies ${label} as unavailable`, () => {
        expect(classifyPromptSubmitError(error)).toBe("unavailable");
      });
    }

    const notUnavailable: Array<[string, unknown, string]> = [
      ["HTTP 400", { status: 400, message: "bad request" }, "other"],
      ["HTTP 401", { status: 401 }, "other"],
      ["HTTP 429", { status: 429, message: "rate limited" }, "other"],
      ["HTTP 500", { status: 500, message: "boom" }, "other"],
      ["HTTP 409", { status: 409 }, "busy"],
      ["HTTP 404", { status: 404 }, "session_not_found"],
      ["UnexpectedStatus 429", { reason: "UnexpectedStatus", cause: { status: 429 } }, "other"],
    ];
    for (const [label, error, expected] of notUnavailable) {
      it(`does not classify ${label} as unavailable`, () => {
        expect(classifyPromptSubmitError(error)).toBe(expected);
      });
    }
  });
});
