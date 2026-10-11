import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "../../src/utils/with-timeout.js";

describe("utils/with-timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves with the result and clears the timer", async () => {
    const result = await withTimeout(async () => "done", 1000);

    expect(result).toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates a rejection of the wrapped call and clears the timer", async () => {
    await expect(withTimeout(async () => Promise.reject(new Error("boom")), 1000)).rejects.toThrow("boom");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects on timeout and aborts the signal", async () => {
    let capturedSignal: AbortSignal | undefined;
    const pending = withTimeout((signal) => {
      capturedSignal = signal;
      return new Promise<never>(() => {});
    }, 1000);
    const assertion = expect(pending).rejects.toThrow("Timed out after 1000ms");

    expect(capturedSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(capturedSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not abort the signal when the call finishes in time", async () => {
    let capturedSignal: AbortSignal | undefined;
    await withTimeout(async (signal) => {
      capturedSignal = signal;
    }, 1000);
    await vi.advanceTimersByTimeAsync(2000);

    expect(capturedSignal?.aborted).toBe(false);
  });
});
