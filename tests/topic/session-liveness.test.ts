import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn(async () => ({ client: { session: { get: mocked.get } } })),
}));

import { checkSessionLiveness } from "../../src/topic/reconcile-startup.js";

beforeEach(() => mocked.get.mockReset());

describe("D-06 checkSessionLiveness", () => {
  it("is true when the session exists", async () => {
    mocked.get.mockResolvedValue({ id: "ses_1" });
    expect(await checkSessionLiveness("default", "ses_1")).toBe(true);
  });

  it("is false only for the SDK SessionNotFoundError", async () => {
    mocked.get.mockRejectedValue({ _tag: "SessionNotFoundError", sessionID: "ses_1", message: "x" });
    expect(await checkSessionLiveness("default", "ses_1")).toBe(false);
  });

  it("is unknown for a network error, so nothing is restored or unbound", async () => {
    mocked.get.mockRejectedValue(new Error("fetch failed: ECONNREFUSED"));
    expect(await checkSessionLiveness("default", "ses_1")).toBe("unknown");
  });
});
