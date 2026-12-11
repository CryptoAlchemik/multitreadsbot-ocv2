import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ get: vi.fn(), getClient: vi.fn() }));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClient,
}));

import { checkSessionLiveness } from "../../src/topic/reconcile-startup.js";

beforeEach(() => {
  mocked.get.mockReset();
  mocked.getClient.mockReset();
  mocked.getClient.mockImplementation(async () => ({ client: { session: { get: mocked.get } } }));
});

afterEach(() => vi.useRealTimers());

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

  it("N-01: a hung client and a hung session.get share one 5000 ms deadline", async () => {
    vi.useFakeTimers();
    mocked.getClient.mockImplementation(() => new Promise(() => undefined));

    const result = checkSessionLiveness("default", "ses_1");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await result).toBe("unknown");
  });

  it("N-01: a slow client does not get a second 5000 ms for session.get", async () => {
    vi.useFakeTimers();
    mocked.getClient.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ client: { session: { get: mocked.get } } }), 3_000)),
    );
    mocked.get.mockImplementation(() => new Promise(() => undefined));

    const result = checkSessionLiveness("default", "ses_1");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await result).toBe("unknown");
  });
});
