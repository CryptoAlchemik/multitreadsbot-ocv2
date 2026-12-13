import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveStream } from "../../../src/bot/streaming/live-stream.js";
import { sessionRouteKey, type SessionRoute } from "../../../src/session/route.js";
import { logger } from "../../../src/utils/logger.js";

describe("bot/streaming/live-stream", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("includes the reply keyboard on the existing initial assistant send", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(100);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Assistant start");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Assistant start and more");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendText).toHaveBeenCalledWith("s1", "Assistant start", "raw", true);
    expect(editText).toHaveBeenCalledWith("s1", 100, "Assistant start and more", "raw", false);
  });

  it("replaces a stale stream message after Telegram reports it was not found", async () => {
      vi.useFakeTimers();
      const sendText = vi.fn().mockResolvedValueOnce(100).mockResolvedValueOnce(101);
      const editText = vi
        .fn()
        .mockRejectedValueOnce({ error_code: 400, description: "Bad Request: message to edit not found" });
      const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

      await stream.updateAssistant("s1", "m1", "First");
      await vi.advanceTimersByTimeAsync(50);
      await stream.updateAssistant("s1", "m1", "Updated");
      await vi.advanceTimersByTimeAsync(50);

      expect(editText).toHaveBeenCalledTimes(1);
      await stream.updateAssistant("s1", "m1", "Updated");
      await vi.advanceTimersByTimeAsync(50);
      expect(sendText).toHaveBeenCalledTimes(2);
      expect(sendText).toHaveBeenLastCalledWith("s1", "Updated", "raw", true);
      await stream.updateAssistant("s1", "m1", "Updated");
      await vi.advanceTimersByTimeAsync(50);
      expect(sendText).toHaveBeenCalledTimes(2);
  });

  it("restores a not-found stream message once, then edits the restored message", async () => {
    vi.useFakeTimers();
    const sendText = vi.fn().mockResolvedValueOnce(100).mockResolvedValueOnce(101);
    const editText = vi
      .fn()
      .mockRejectedValueOnce({ error_code: 400, description: "Bad Request: message to edit not found" })
      .mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "First");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Restored text");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Restored text");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(2);
    expect(sendText).toHaveBeenLastCalledWith("s1", "Restored text", "raw", true);
    expect(editText).toHaveBeenCalledTimes(1);

    await stream.updateAssistant("s1", "m1", "Restored text plus more");
    await vi.advanceTimersByTimeAsync(50);

    expect(editText).toHaveBeenLastCalledWith("s1", 101, "Restored text plus more", "raw", false);
    expect(sendText).toHaveBeenCalledTimes(2);
  });

  it("sends only the unseen suffix when Telegram says the stream message cannot be edited", async () => {
    vi.useFakeTimers();
    const sendText = vi.fn().mockResolvedValueOnce(100).mockResolvedValueOnce(101);
    const editText = vi
      .fn()
      .mockRejectedValueOnce({ error_code: 400, description: "Bad Request: message can't be edited" });
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Already visible");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Already visible plus suffix");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(2);
    expect(sendText).toHaveBeenLastCalledWith("s1", " plus suffix", "raw", true);
    expect(stream.getCurrentMessageId("s1")).toBe(101);

    await stream.updateAssistant("s1", "m1", "Already visible plus suffix extended");
    await vi.advanceTimersByTimeAsync(50);
    expect(sendText).toHaveBeenCalledTimes(2);
    expect(editText).toHaveBeenLastCalledWith("s1", 101, "Already visible plus suffix extended", "raw", false);
  });

  it("stops a cannot-edit stream when current text has no safe suffix", async () => {
    vi.useFakeTimers();
    const sendText = vi.fn().mockResolvedValue(100);
    const editText = vi.fn().mockRejectedValue({
      error_code: 400,
      description: "Bad Request: message can't be edited",
    });
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Old visible text");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Replacement text");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Replacement text updated");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(1);
    expect(editText).toHaveBeenCalledTimes(1);
    expect(stream.getCurrentMessageId("s1")).toBeNull();
  });

  it.each([
    { error_code: 500, description: "Internal Server Error" },
    { error_code: 400, description: "Bad Request: unrelated failure" },
  ])("retains stream message ID for non-stale edit errors", async (error) => {
    vi.useFakeTimers();
    const sendText = vi.fn().mockResolvedValue(100);
    const editText = vi.fn().mockRejectedValue(error);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "First");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Updated");
    await vi.advanceTimersByTimeAsync(50);

    expect(stream.getCurrentMessageId("s1")).toBe(100);
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it("keeps assistant and service updates in one stream lane", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(101);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Assistant start");
    stream.pushServiceUpdate("s1", "⏳ bash npm test");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledWith(
      "s1",
      "Assistant start\n\n⏳ bash npm test",
      "raw",
      true,
    );
    expect(editText).not.toHaveBeenCalled();
  });

  it("keeps the thinking line and appends assistant text below it", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(102);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.showThinking("s1", "Thinking");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant("s1", "m1", "Assistant start");
    await vi.advanceTimersByTimeAsync(50);

    expect(editText).toHaveBeenCalledWith("s1", 102, "Thinking\n\nAssistant start", "raw", false);
  });

  it("keeps the first assistant message when a second messageId completes right after it", async () => {
    // Given two assistant messages completing back to back in the same session.
    vi.useFakeTimers();
    const sentTexts: string[] = [];
    const sendText = vi.fn(async (_route: SessionRoute | string, text: string) => {
      sentTexts.push(text);
      return 10;
    });
    const editText = vi.fn(async (_route: SessionRoute | string, _messageId: number, text: string) => {
      sentTexts.push(text);
    });
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    // When both complete and the stream is flushed.
    await stream.completeAssistant("s1", "m1", "First message");
    await stream.completeAssistant("s1", "m2", "Second message");
    await stream.flushSession("s1");
    await vi.advanceTimersByTimeAsync(50);

    // Then the first preview is exactly the first message: the second message must not be
    // concatenated into it, and it must not be sent in the same preview text.
    expect(sentTexts).toEqual(["First message", "Second message"]);
    expect(sentTexts.some((text) => text.includes("First message") && text.includes("Second message"))).toBe(false);
  });

  it("starts a new streamed message after a file boundary seal", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(10).mockResolvedValueOnce(11);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.completeAssistant("s1", "m1", "Before file");
    await stream.sealCurrentMessage("s1");
    await stream.updateAssistant("s1", "m1", "Before file\n\nAfter file");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, "s1", "Before file", "raw", true);
    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "After file", "raw", true);
  });

  it("does not replay the just-sealed assistant prefix after a file boundary", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(12).mockResolvedValueOnce(13);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Cycle 1: first update to the file.");
    await vi.advanceTimersByTimeAsync(50);

    await stream.sealCurrentMessage("s1", false, true);
    await stream.updateAssistant(
      "s1",
      "m2",
      "Cycle 1: first update to the file.\n\nCycle 2: second update to the file.",
    );
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(
      1,
      "s1",
      "Cycle 1: first update to the file.",
      "raw",
      true,
    );
    expect(sendText).toHaveBeenNthCalledWith(
      2,
      "s1",
      "Cycle 2: second update to the file.",
      "raw",
      true,
    );
  });

  it("keeps the head of a different message that only shares the sealed sentence as a prefix (D5)", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(12).mockResolvedValueOnce(13);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Done.");
    await vi.advanceTimersByTimeAsync(50);

    await stream.sealCurrentMessage("s1", false, true);
    await stream.updateAssistant("s1", "m2", "Done. Next step is the deploy");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "Done. Next step is the deploy", "raw", true);
  });

  it("starts a fresh streamed message after a hard seal", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(14).mockResolvedValueOnce(15);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Before question");
    await vi.advanceTimersByTimeAsync(50);

    await stream.sealCurrentMessage("s1", true);
    await stream.updateAssistant("s1", "m1", "After question");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, "s1", "Before question", "raw", true);
    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "After question", "raw", true);
  });

  it("starts a new service stream after an assistant-only boundary break", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(16).mockResolvedValueOnce(17);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Interim answer");
    await vi.advanceTimersByTimeAsync(50);

    await stream.breakServiceBoundary("s1");
    stream.replaceServiceByPrefix("s1", "__tool__:call-1", "⏳ bash npm test");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, "s1", "Interim answer", "raw", true);
    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "⏳ bash npm test", "raw", false);
    expect(editText).not.toHaveBeenCalled();
  });

  it("starts a new assistant stream after a service-only boundary break", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(21).mockResolvedValueOnce(22);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.replaceServiceByPrefix("s1", "__tool__:call-1", "⏳ bash npm test");
    await vi.advanceTimersByTimeAsync(50);

    await stream.updateAssistant("s1", "m2", "Small reply");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, "s1", "⏳ bash npm test", "raw", false);
    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "Small reply", "raw", true);
    expect(editText).not.toHaveBeenCalled();
  });

  it("updates the current assistant entry in place while keeping service order", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(20);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "First message");
    await vi.advanceTimersByTimeAsync(50);
    stream.pushServiceUpdate("s1", "✅ tool finished");
    await stream.updateAssistant("s1", "m1", "First message extended");
    await vi.advanceTimersByTimeAsync(50);

    expect(editText).toHaveBeenCalledWith(
      "s1",
      20,
      "First message extended\n\n✅ tool finished",
      "raw",
      false,
    );
  });

  it("rolls over into a new message when the stream exceeds Telegram length", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(31).mockResolvedValueOnce(32);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    const longText = `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`;
    await stream.updateAssistant("s1", "m1", longText);
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(2);
    expect(sendText.mock.calls[0][1].length).toBeLessThanOrEqual(4096);
    expect(sendText.mock.calls[1][1].length).toBeLessThanOrEqual(4096);
    expect(editText).not.toHaveBeenCalled();
  });

  it("truncates oversized replaceable service updates so they remain replaceable", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(51);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.replaceServiceByPrefix("s1", "🧩", `🧩 ${"x".repeat(5000)}`);
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendText.mock.calls[0][1].length).toBeLessThanOrEqual(3500);
  });

  it("replaces prior replace-keyed service updates instead of accumulating them", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(52);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.replaceServiceByPrefix("s1", "__todo__", "⏳ todo step 1");
    await vi.advanceTimersByTimeAsync(50);
    stream.replaceServiceByPrefix("s1", "__todo__", "✅ todo step 2");
    await vi.advanceTimersByTimeAsync(50);

    const internalState = (
      stream as unknown as {
        states: Map<
          string,
          {
            service: { updates: string[] };
          }
        >;
      }
    ).states.get(sessionRouteKey({ serverId: "default", sessionId: "s1" }));

    expect(editText).toHaveBeenLastCalledWith("s1", 52, "✅ todo step 2", "raw", false);
    expect(internalState?.service.updates).toEqual(["✅ todo step 2"]);
  });

  it("keeps completed subagent cards in history while sending each later card once", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(54).mockResolvedValueOnce(55);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.replaceServiceByPrefix("s1", "🧩", "🧩 Card A: running");
    await vi.advanceTimersByTimeAsync(50);
    stream.replaceServiceByPrefix("s1", "🧩", "🧩 Card A: completed");
    await vi.advanceTimersByTimeAsync(50);
    await stream.sealCurrentMessage("s1");
    stream.replaceServiceByPrefix("s1", "🧩", "🧩 Card A: completed\n\n🧩 Card B: running");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, "s1", "🧩 Card A: running", "raw", false);
    expect(editText).toHaveBeenLastCalledWith("s1", 54, "🧩 Card A: completed", "raw", false);
    expect(sendText).toHaveBeenNthCalledWith(2, "s1", "🧩 Card B: running", "raw", false);
  });

  it("replaces a tool status update in place when the same call progresses", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(53);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    stream.replaceServiceByPrefix("s1", "__tool__:call-1", "⏳ bash npm test");
    await vi.advanceTimersByTimeAsync(50);
    stream.replaceServiceByPrefix("s1", "__tool__:call-1", "✅ bash npm test");
    await vi.advanceTimersByTimeAsync(50);

    const internalState = (
      stream as unknown as {
        states: Map<
          string,
          {
            service: { updates: string[] };
          }
        >;
      }
    ).states.get(sessionRouteKey({ serverId: "default", sessionId: "s1" }));

    expect(sendText).toHaveBeenCalledWith("s1", "⏳ bash npm test", "raw", false);
    expect(editText).toHaveBeenLastCalledWith("s1", 53, "✅ bash npm test", "raw", false);
    expect(internalState?.service.updates).toEqual(["✅ bash npm test"]);
  });

  it("keeps assistant rollover progress correct across trimmed boundaries", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(61).mockResolvedValueOnce(62);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    const firstPass = `${"A".repeat(4094)}\n\nB`;
    await stream.updateAssistant("s1", "m1", firstPass);
    await vi.advanceTimersByTimeAsync(50);

    await stream.updateAssistant("s1", "m1", `${firstPass}CCCC`);
    await vi.advanceTimersByTimeAsync(50);

    const renderedParts = sendText.mock.calls.map((call) => call[1]);
    expect(renderedParts[0]).toBe("A".repeat(4094));
    expect(renderedParts[1]).toBe("B");
    expect(editText).toHaveBeenLastCalledWith("s1", 62, "BCCCC", "raw", false);
  });

  it("removes duplicate assistant text after final delivery while keeping service history", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(71);
    const editText = vi.fn().mockResolvedValue(undefined);
    const deleteText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });

    stream.showThinking("s1", "Thinking");
    await stream.updateAssistant("s1", "m1", "Final answer");
    await vi.advanceTimersByTimeAsync(50);

    await stream.cleanupAfterFinalDelivery("s1");

    expect(editText).toHaveBeenLastCalledWith("s1", 71, "Thinking", "raw", false);
    expect(deleteText).not.toHaveBeenCalled();
  });

  it("deletes the transient stream message when it only contained assistant text", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(81);
    const editText = vi.fn().mockResolvedValue(undefined);
    const deleteText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Final answer");
    await vi.advanceTimersByTimeAsync(50);

    await stream.cleanupAfterFinalDelivery("s1");

    expect(deleteText).toHaveBeenCalledWith("s1", 81);
    expect(editText).not.toHaveBeenCalled();
  });

  it("deletes rolled assistant-only stream messages during final cleanup", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(91).mockResolvedValueOnce(92);
    const editText = vi.fn().mockResolvedValue(undefined);
    const deleteText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });

    const longText = `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`;
    await stream.updateAssistant("s1", "m1", longText);
    await vi.advanceTimersByTimeAsync(50);

    await stream.cleanupAfterFinalDelivery("s1");

    expect(deleteText).toHaveBeenNthCalledWith(1, "s1", 91);
    expect(deleteText).toHaveBeenNthCalledWith(2, "s1", 92);
  });

  it("skips a 400 'can't be deleted' during final cleanup, logs WARN and still deletes the rest (R3-1)", async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const sendText = vi.fn().mockResolvedValueOnce(91).mockResolvedValueOnce(92);
    const editText = vi.fn().mockResolvedValue(undefined);
    const tooOld = Object.assign(new Error("Bad Request: message can't be deleted"), {
      error_code: 400,
      description: "Bad Request: message can't be deleted",
    });
    const deleteText = vi.fn().mockRejectedValueOnce(tooOld).mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`);
    await vi.advanceTimersByTimeAsync(50);

    await expect(stream.cleanupAfterFinalDelivery("s1")).resolves.toBeUndefined();

    expect(deleteText).toHaveBeenNthCalledWith(1, "s1", 91);
    expect(deleteText).toHaveBeenNthCalledWith(2, "s1", 92);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Stream message is no longer deletable"),
      expect.objectContaining({ messageId: 91, operation: "cleanup_after_final_delivery" }),
    );
  });

  it("still rethrows other delete errors during final cleanup (R3-1)", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(91).mockResolvedValueOnce(92);
    const editText = vi.fn().mockResolvedValue(undefined);
    const deleteText = vi.fn().mockRejectedValue(Object.assign(new Error("Too Many Requests"), { error_code: 429 }));
    const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`);
    await vi.advanceTimersByTimeAsync(50);

    await expect(stream.cleanupAfterFinalDelivery("s1")).rejects.toThrow("Too Many Requests");
  });

  it("hands a failed task's error to its caller without leaving an unhandled rejection (F-1)", async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const sendText = vi.fn().mockResolvedValueOnce(91).mockResolvedValueOnce(92);
      const editText = vi.fn().mockResolvedValue(undefined);
      const deleteText = vi.fn().mockRejectedValue(Object.assign(new Error("Too Many Requests"), { error_code: 429 }));
      const stream = new LiveStream({ sendText, editText, deleteText, throttleMs: 50 });
      await stream.updateAssistant("s1", "m1", `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`);
      await vi.advanceTimersByTimeAsync(50);

      // The caller still gets the task's own error.
      await expect(stream.cleanupAfterFinalDelivery("s1")).rejects.toThrow("Too Many Requests");
      // Let Node report unhandled rejections (it does so after the microtask queue drains).
      vi.useRealTimers();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(unhandled).toEqual([]);
      // The lane keeps working after the failed task.
      await expect(stream.flushSession("s1")).resolves.toBeUndefined();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("finalizes a single assistant-only stream message in place", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(101);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Final answer");
    await vi.advanceTimersByTimeAsync(50);

    await expect(
      stream.finalizeCurrentMessage("s1", {
        format: "markdown_v2",
        includeKeyboard: true,
        rawFallbackText: "Final answer",
      }),
    ).resolves.toBe(true);

    expect(editText).toHaveBeenLastCalledWith(
      "s1",
      101,
      "Final answer",
      "markdown_v2",
      true,
      "Final answer",
    );
    const internalState = (
      stream as unknown as {
        states: Map<
          string,
          {
            messageId: number | null;
            entries: unknown[];
          }
        >;
      }
    ).states.get(sessionRouteKey({ serverId: "default", sessionId: "s1" }));
    expect(internalState?.messageId).toBeNull();
    expect(internalState?.entries).toEqual([]);
  });

  it("reports the streamed Telegram message ID before in-place finalization clears it", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(101);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Final answer");
    await vi.advanceTimersByTimeAsync(50);

    expect(stream.getCurrentMessageId("s1")).toBe(101);
    expect(stream.getLastDeliveredMessageIds("s1")).toEqual([101]);
  });

  it("keeps the finalized Telegram message ID visible to the caller after in-place finalization", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValue(101);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    await stream.updateAssistant("s1", "m1", "Final answer");
    await vi.advanceTimersByTimeAsync(50);
    const idBeforeFinalize = stream.getCurrentMessageId("s1");
    await stream.finalizeCurrentMessage("s1", {
      format: "markdown_v2",
      includeKeyboard: true,
      rawFallbackText: "Final answer",
    });

    expect(idBeforeFinalize).toBe(101);
    expect(stream.getLastDeliveredMessageIds("s1")).toEqual([]);
  });

  it("does not finalize in place after stream rollover", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(111).mockResolvedValueOnce(112);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });

    const longText = `${"A".repeat(3000)}\n\n${"B".repeat(1800)}`;
    await stream.updateAssistant("s1", "m1", longText);
    await vi.advanceTimersByTimeAsync(50);

    await expect(
      stream.finalizeCurrentMessage("s1", {
        format: "markdown_v2",
        includeKeyboard: true,
        rawFallbackText: longText,
      }),
    ).resolves.toBe(false);

    expect(editText).not.toHaveBeenCalledWith(
      "s1",
      112,
      expect.any(String),
      "markdown_v2",
      true,
      longText,
    );
  });

  it("keeps same-id routes in separate stream state and delivery lanes", async () => {
    vi.useFakeTimers();

    const sendText = vi.fn().mockResolvedValueOnce(201).mockResolvedValueOnce(202);
    const editText = vi.fn().mockResolvedValue(undefined);
    const stream = new LiveStream({ sendText, editText, throttleMs: 50 });
    const routeA: SessionRoute = { serverId: "server-a", sessionId: "shared" };
    const routeB: SessionRoute = { serverId: "server-b", sessionId: "shared" };

    await stream.updateAssistant(routeA, "m-a", "A first");
    await stream.updateAssistant(routeB, "m-b", "B first");
    await vi.advanceTimersByTimeAsync(50);
    await stream.updateAssistant(routeA, "m-a", "A edited");
    await vi.advanceTimersByTimeAsync(50);

    expect(sendText).toHaveBeenNthCalledWith(1, routeA, "A first", "raw", true);
    expect(sendText).toHaveBeenNthCalledWith(2, routeB, "B first", "raw", true);
    expect(editText).toHaveBeenCalledWith(routeA, 201, "A edited", "raw", false);
    expect(editText).not.toHaveBeenCalledWith(routeB, 202, expect.any(String), "raw", false);
    expect(
      (stream as unknown as { states: Map<string, unknown> }).states.has(sessionRouteKey(routeA)),
    ).toBe(true);
    expect(
      (stream as unknown as { states: Map<string, unknown> }).states.has(sessionRouteKey(routeB)),
    ).toBe(true);
  });
});
