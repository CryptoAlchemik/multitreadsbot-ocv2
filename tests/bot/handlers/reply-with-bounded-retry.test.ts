import { describe, expect, it, vi } from "vitest";
import { replyWithBoundedRetry } from "../../../src/bot/utils/send-with-markdown-fallback.js";

describe("replyWithBoundedRetry", () => {
  it("retries on 429 up to maxRetries and resolves when successful", async () => {
    const error429 = { parameters: { retry_after: 0.01 } };
    const replyMock = vi
      .fn()
      .mockRejectedValueOnce(error429)
      .mockResolvedValueOnce({ message_id: 1234 });

    const ctx = { reply: replyMock } as never;

    const result = await replyWithBoundedRetry(ctx, "Test message", { reply_markup: {} as never });
    expect(result).toEqual({ message_id: 1234 });
    expect(replyMock).toHaveBeenCalledTimes(2);
  });

  it("rethrows error when retries are exhausted", async () => {
    const error429 = { parameters: { retry_after: 0.01 } };
    const replyMock = vi.fn().mockRejectedValue(error429);
    const ctx = { reply: replyMock } as never;

    await expect(
      replyWithBoundedRetry(ctx, "Test message", undefined, 2),
    ).rejects.toEqual(error429);
    expect(replyMock).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it("rethrows immediately if not a 429 rate limit error", async () => {
    const genericError = new Error("Network down");
    const replyMock = vi.fn().mockRejectedValue(genericError);
    const ctx = { reply: replyMock } as never;

    await expect(
      replyWithBoundedRetry(ctx, "Test message", undefined, 3),
    ).rejects.toThrow("Network down");
    expect(replyMock).toHaveBeenCalledTimes(1);
  });
});
