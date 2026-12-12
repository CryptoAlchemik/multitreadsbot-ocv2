import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionOutputCoordinator } from "../../src/bot/session-output-coordinator.js";
import { sessionRouteKey, type SessionRoute } from "../../src/session/route.js";
import { logger } from "../../src/utils/logger.js";

describe("bot/session-output-coordinator", () => {
  function createCoordinator(overrides?: {
    onFinalizeSession?: ReturnType<typeof vi.fn>;
    onFinalDeliveryCommitted?: ReturnType<typeof vi.fn>;
  }): SessionOutputCoordinator {
    return new SessionOutputCoordinator({
      settleMs: 100,
      onFinalizeSession: overrides?.onFinalizeSession ?? vi.fn().mockResolvedValue(true),
      onFinalDeliveryCommitted:
        overrides?.onFinalDeliveryCommitted ?? vi.fn().mockResolvedValue(undefined),
      handlers: {
        onAssistantUpdate: vi.fn().mockResolvedValue(undefined),
        onAssistantComplete: vi.fn().mockResolvedValue(undefined),
        onTool: vi.fn().mockResolvedValue(undefined),
        onSubagent: vi.fn().mockResolvedValue(undefined),
        onToolFile: vi.fn().mockResolvedValue(undefined),
        onQuestion: vi.fn().mockResolvedValue(undefined),
        onPermission: vi.fn().mockResolvedValue(undefined),
        onThinking: vi.fn().mockResolvedValue(undefined),
        onSessionError: vi.fn().mockResolvedValue(undefined),
        onSessionRetry: vi.fn().mockResolvedValue(undefined),
      },
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("runs session tasks sequentially", async () => {
    const calls: string[] = [];
    const coordinator = createCoordinator();

    coordinator.enqueue("s1", async () => {
      calls.push("first:start");
      await Promise.resolve();
      calls.push("first:end");
    });

    coordinator.enqueue("s1", async () => {
      calls.push("second");
    });

    await vi.runAllTimersAsync();

    expect(calls).toEqual(["first:start", "first:end", "second"]);
  });

  it("keeps same-session server routes in independent delivery lanes", async () => {
    // Given two servers whose emitted session IDs collide.
    const calls: string[] = [];
    const coordinator = createCoordinator();
    const serverA: SessionRoute = { serverId: "server-a", sessionId: "shared" };
    const serverB: SessionRoute = { serverId: "server-b", sessionId: "shared" };

    // When both routes enqueue visible delivery work.
    coordinator.enqueue(serverA, async () => calls.push("server-a tool"));
    coordinator.enqueue(serverB, async () => calls.push("server-b final"));
    await vi.runAllTimersAsync();

    // Then both routes retain an independently deliverable action.
    expect(calls).toEqual(["server-a tool", "server-b final"]);
  });

  it("delays finalization until the session has been quiet for settleMs", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.markActivity("s1");
    coordinator.scheduleFinalDelivery("s1");

    await vi.advanceTimersByTimeAsync(80);
    coordinator.markActivity("s1");
    await vi.advanceTimersByTimeAsync(80);

    expect(onFinalizeSession).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);

    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
    expect(onFinalizeSession).toHaveBeenCalledWith("s1", null);
  });

  it("cancels pending finalization", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.scheduleFinalDelivery("s1");
    coordinator.cancelFinalDelivery("s1");

    await vi.runAllTimersAsync();

    expect(onFinalizeSession).not.toHaveBeenCalled();
  });

  it("dispatches typed actions to the matching handlers in session order", async () => {
    const calls: string[] = [];
    const coordinator = new SessionOutputCoordinator({
      settleMs: 100,
      onFinalizeSession: vi.fn().mockResolvedValue(true),
      onFinalDeliveryCommitted: vi.fn().mockResolvedValue(undefined),
      handlers: {
        onAssistantUpdate: vi.fn(async () => {
          calls.push("assistant_update:start");
          await Promise.resolve();
          calls.push("assistant_update:end");
        }),
        onAssistantComplete: vi.fn(async () => {
          calls.push("assistant_complete");
        }),
        onTool: vi.fn(async () => {
          calls.push("tool");
        }),
        onSubagent: vi.fn().mockResolvedValue(undefined),
        onToolFile: vi.fn().mockResolvedValue(undefined),
        onQuestion: vi.fn().mockResolvedValue(undefined),
        onPermission: vi.fn().mockResolvedValue(undefined),
        onThinking: vi.fn().mockResolvedValue(undefined),
        onSessionError: vi.fn().mockResolvedValue(undefined),
        onSessionRetry: vi.fn().mockResolvedValue(undefined),
      },
    });

    coordinator.dispatch({ kind: "assistant_update", sessionId: "s1", messageId: "m1", text: "a" });
    coordinator.dispatch({
      kind: "tool",
      sessionId: "s1",
      toolInfo: {} as never,
      visibleToUser: true,
    });
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "done",
    });

    await vi.runAllTimersAsync();

    expect(calls).toEqual([
      "assistant_update:start",
      "assistant_update:end",
      "tool",
      "assistant_complete",
    ]);
  });

  it("retains the stable assistant message ID with the pending completion", () => {
    // Given: a completion with its OpenCode assistant identity.
    const coordinator = createCoordinator();
    const route: SessionRoute = { serverId: "server-a", sessionId: "session-a" };

    // When: the completion is dispatched.
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: route.sessionId,
      sessionRoute: route,
      messageId: "assistant-a",
      text: "completed",
    });

    // Then: finalization can consume the same stable identity and text.
    expect(coordinator.getPendingCompletion(route)).toMatchObject({
      messageId: "assistant-a",
      text: "completed",
    });
  });

  it("routes session errors through the error handler and cancels pending finalization", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const onSessionError = vi.fn().mockResolvedValue(undefined);
    const coordinator = new SessionOutputCoordinator({
      settleMs: 100,
      onFinalizeSession,
      onFinalDeliveryCommitted: vi.fn().mockResolvedValue(undefined),
      handlers: {
        onAssistantUpdate: vi.fn().mockResolvedValue(undefined),
        onAssistantComplete: vi.fn().mockResolvedValue(undefined),
        onTool: vi.fn().mockResolvedValue(undefined),
        onSubagent: vi.fn().mockResolvedValue(undefined),
        onToolFile: vi.fn().mockResolvedValue(undefined),
        onQuestion: vi.fn().mockResolvedValue(undefined),
        onPermission: vi.fn().mockResolvedValue(undefined),
        onThinking: vi.fn().mockResolvedValue(undefined),
        onSessionError,
        onSessionRetry: vi.fn().mockResolvedValue(undefined),
      },
    });

    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    coordinator.dispatch({ kind: "session_error", sessionId: "s1", message: "boom" });

    await vi.runAllTimersAsync();

    expect(onSessionError).toHaveBeenCalledWith({
      kind: "session_error",
      sessionId: "s1",
      message: "boom",
    });
    expect(onFinalizeSession).not.toHaveBeenCalled();
  });

  it("reschedules finalization when a visible tool action arrives", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(80);
    coordinator.dispatch({
      kind: "tool",
      sessionId: "s1",
      toolInfo: {} as never,
      visibleToUser: true,
    });
    await vi.advanceTimersByTimeAsync(80);

    expect(onFinalizeSession).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);

    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
  });

  it("does not reschedule finalization for hidden tool actions", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(80);
    coordinator.dispatch({
      kind: "tool",
      sessionId: "s1",
      toolInfo: {} as never,
      visibleToUser: false,
    });
    await vi.advanceTimersByTimeAsync(20);

    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
  });

  it("passes the latest assistant completion text into finalization", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "First",
    });
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m2",
      text: "Second",
    });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
    expect(onFinalizeSession).toHaveBeenCalledWith("s1", "Second");
  });

  it("keeps the pending completion when finalization reports failure", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const coordinator = createCoordinator({ onFinalizeSession });

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "Retry me",
    });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(1, "s1", "Retry me");

    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "Retry me");
  });

  it("stops rescheduling finalization after the retry limit", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(false);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "Retry me",
    });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenCalledTimes(5);
  });

  it("reschedules finalization when onFinalizeSession throws, and warns with session context (D12)", async () => {
    const warn = vi.spyOn(logger, "warn");
    const onFinalizeSession = vi
      .fn()
      .mockRejectedValueOnce(new Error("edit failed"))
      .mockResolvedValueOnce(true);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Retry me" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Final session delivery threw"),
      expect.objectContaining({ sessionRoute: expect.anything(), attempts: 1 }),
    );

    // The throw counts as a failed attempt, so a retry is scheduled and the route is not stuck.
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(2);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "Retry me");
  });

  it("stops rescheduling after the attempt limit when onFinalizeSession keeps throwing (D12)", async () => {
    const onFinalizeSession = vi.fn().mockRejectedValue(new Error("edit failed"));
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Retry me" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.runAllTimersAsync();

    // Same bound as a returned false: MAX_FINAL_DELIVERY_ATTEMPTS, then the route stops retrying.
    expect(onFinalizeSession).toHaveBeenCalledTimes(5);
  });

  it("retries again after new activity once the attempt limit was exhausted (R3-2)", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(false);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Retry me" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.runAllTimersAsync();
    expect(onFinalizeSession).toHaveBeenCalledTimes(5);

    // The route is stuck after exhaustion. New activity restarts delivery with a fresh budget,
    // so the next failure does not exhaust it on the very first attempt.
    onFinalizeSession.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
    coordinator.markActivity("s1");
    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenCalledTimes(8);
    expect(onFinalDeliveryCommitted).toHaveBeenCalledTimes(1);
  });

  it("keeps the attempt bound when activity arrives before the limit is reached (R3-2)", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(false);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Retry me" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    coordinator.markActivity("s1");
    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenCalledTimes(5);
  });

  it("does not resend a completion repeatedly after a permanent final edit error", async () => {
    // Given a final delivery that retries unsuccessfully after a permanent edit error.
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 7999 });
    const onFinalizeSession = vi.fn(async (_sessionId: string, text: string | null) => {
      if (text !== null) await sendMessage({ chat_id: 7999, text });
      return false;
    });
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Full answer" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    // When the coordinator exhausts finalization retries.
    await vi.runAllTimersAsync();

    // Then finalization is capped and cannot issue an unbounded resend.
    expect(onFinalizeSession).toHaveBeenCalledTimes(5);
    expect(sendMessage).toHaveBeenCalledTimes(5);
    expect(sendMessage).toHaveBeenCalledWith({ chat_id: 7999, text: "Full answer" });
  });

  it("resets finalization retry attempts after a successful retry", async () => {
    const onFinalizeSession = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(2);

    // A successful delivery clears the first cycle's retry counter.
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "First");
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m2", text: "Second" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(3);

    for (let attempt = 4; attempt <= 6; attempt += 1) {
      await vi.advanceTimersByTimeAsync(100);
      expect(onFinalizeSession).toHaveBeenCalledTimes(attempt);
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(7);
  });

  it("resets retry attempts after clearing all coordinator state", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(false);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(2);

    coordinator.clearAll();
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m2", text: "Second" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenCalledTimes(3);

    for (let attempt = 4; attempt <= 7; attempt += 1) {
      await vi.advanceTimersByTimeAsync(100);
      expect(onFinalizeSession).toHaveBeenCalledTimes(attempt);
    }
  });

  it("flushes pending final delivery immediately for the next prompt", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "Reply",
    });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    const flushed = await coordinator.flushPendingFinalDelivery("s1");

    expect(flushed).toBe(true);
    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
    expect(onFinalizeSession).toHaveBeenCalledWith("s1", "Reply");
    expect(onFinalDeliveryCommitted).toHaveBeenCalledWith("s1");
  });

  it("does not commit an older finalization when a newer completion arrives during delivery", async () => {
    let releaseFirstFinalize: (() => void) | null = null;
    const onFinalizeSession = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            releaseFirstFinalize = () => resolve(true);
          }),
      )
      .mockResolvedValueOnce(true);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "Old",
    });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(1, "s1", "Old");

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m2",
      text: "New",
    });
    releaseFirstFinalize?.();
    await Promise.resolve();

    expect(onFinalDeliveryCommitted).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);

    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "New");
    expect(onFinalDeliveryCommitted).toHaveBeenCalledTimes(1);
    expect(onFinalDeliveryCommitted).toHaveBeenCalledWith("s1");
  });

  it("finalizes a late completion after an idle delivery already committed", async () => {
    // Given an idle session whose null finalization has already committed.
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });

    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(1, "s1", null);
    expect(onFinalDeliveryCommitted).toHaveBeenCalledTimes(1);

    // When a completion arrives after that commit without another idle event.
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionId: "s1",
      messageId: "m1",
      text: "Late reply",
    });
    await vi.advanceTimersByTimeAsync(100);

    // Then the late text is finalized in a second delivery.
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "Late reply");
  });

  it("commits idle delivery without completion so callers can clear run metadata", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });

    coordinator.dispatch({ kind: "session_idle", sessionId: "empty-run" });
    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenCalledWith("empty-run", null);
    expect(onFinalDeliveryCommitted).toHaveBeenCalledWith("empty-run");
  });

  it("preserves a completion arriving while an empty idle finalization is running", async () => {
    let releaseFinalize: (() => void) | undefined;
    const onFinalizeSession = vi.fn().mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (releaseFinalize = () => resolve(true))),
    ).mockResolvedValueOnce(true);
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });

    const delivery = vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(onFinalizeSession).toHaveBeenCalledOnce());
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "Later reply" });
    releaseFinalize?.();
    await delivery;
    await vi.advanceTimersByTimeAsync(100);

    expect(onFinalizeSession).toHaveBeenNthCalledWith(1, "s1", null);
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, "s1", "Later reply");
  });

  it("keeps same-id routes isolated through pending completion, flush, and cancellation", async () => {
    const onFinalizeSession = vi.fn().mockResolvedValue(true);
    const onFinalDeliveryCommitted = vi.fn().mockResolvedValue(undefined);
    const coordinator = createCoordinator({ onFinalizeSession, onFinalDeliveryCommitted });
    const routeA: SessionRoute = { serverId: "server-a", sessionId: "shared" };
    const routeB: SessionRoute = { serverId: "server-b", sessionId: "shared" };

    coordinator.dispatch({
      kind: "assistant_complete",
      sessionRoute: routeA,
      sessionId: routeA.sessionId,
      messageId: "m-a",
      text: "A completion",
    });
    coordinator.dispatch({
      kind: "assistant_complete",
      sessionRoute: routeB,
      sessionId: routeB.sessionId,
      messageId: "m-b",
      text: "B completion",
    });
    coordinator.dispatch({ kind: "session_idle", sessionRoute: routeA, sessionId: routeA.sessionId });
    coordinator.dispatch({ kind: "session_idle", sessionRoute: routeB, sessionId: routeB.sessionId });

    await coordinator.flushPendingFinalDelivery(routeA);
    coordinator.cancelFinalDelivery(routeA);
    await vi.runAllTimersAsync();

    expect(onFinalizeSession).toHaveBeenNthCalledWith(1, routeA, "A completion");
    expect(onFinalizeSession).toHaveBeenNthCalledWith(2, routeB, "B completion");
    expect(onFinalDeliveryCommitted).toHaveBeenNthCalledWith(1, routeA);
    expect(onFinalDeliveryCommitted).toHaveBeenNthCalledWith(2, routeB);
    expect(
      (coordinator as unknown as { pendingAssistantCompletions: Map<string, unknown> })
        .pendingAssistantCompletions.has(sessionRouteKey(routeB)),
    ).toBe(false);
  });

  it("delivers every completion queued inside the settle window in completion order", async () => {
    // Given two assistant messages complete before the session goes idle.
    const delivered: string[] = [];
    const onFinalizeSession = vi.fn(async (route: SessionRoute | string) => {
      for (const completion of coordinator.getPendingCompletions(route)) {
        delivered.push(completion.text);
      }
      return true;
    });
    const coordinator = createCoordinator({ onFinalizeSession });

    // When both complete and the session settles.
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m2", text: "Second" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.runAllTimersAsync();

    // Then both texts are delivered once, in completion order.
    expect(delivered).toEqual(["First", "Second"]);
    expect(onFinalizeSession).toHaveBeenCalledTimes(1);
  });

  it("delivers a completion that arrives after an earlier one was already committed", async () => {
    // Given the first completion has been delivered and committed.
    const delivered: string[] = [];
    const onFinalizeSession = vi.fn(async (route: SessionRoute | string) => {
      for (const completion of coordinator.getPendingCompletions(route)) {
        delivered.push(completion.text);
      }
      return true;
    });
    const coordinator = createCoordinator({ onFinalizeSession });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.advanceTimersByTimeAsync(100);

    // When a second completion arrives later and the session settles again.
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m2", text: "Second" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.runAllTimersAsync();

    // Then each text is delivered exactly once, in order.
    expect(delivered).toEqual(["First", "Second"]);
  });

  it("sends a single message when the same assistant messageId completes twice", async () => {
    // Given the same OpenCode message reports completion twice with an updated text.
    const delivered: string[] = [];
    const onFinalizeSession = vi.fn(async (route: SessionRoute | string) => {
      for (const completion of coordinator.getPendingCompletions(route)) {
        delivered.push(completion.text);
      }
      return true;
    });
    const coordinator = createCoordinator({ onFinalizeSession });

    // When the duplicate arrives and the session settles.
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First v2" });
    coordinator.dispatch({ kind: "session_idle", sessionId: "s1" });
    await vi.runAllTimersAsync();

    // Then the entry is updated in place and delivered once with the latest text.
    expect(delivered).toEqual(["First v2"]);
  });

  it("drops every queued completion when the route is cleared", () => {
    const coordinator = createCoordinator();
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "assistant_complete", sessionId: "s1", messageId: "m2", text: "Second" });

    coordinator.clearSession("s1");

    expect(coordinator.getPendingCompletions("s1")).toEqual([]);
  });

  it("logs debug diagnostics when a completion is queued and when a messageId is overwritten", () => {
    const debug = vi.spyOn(logger, "debug");
    const coordinator = createCoordinator();
    const route: SessionRoute = { serverId: "server-a", sessionId: "s1" };

    coordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId: "s1", messageId: "m1", text: "First" });
    coordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId: "s1", messageId: "m1", text: "First v2" });
    coordinator.dispatch({ kind: "assistant_complete", sessionRoute: route, sessionId: "s1", messageId: "m2", text: "Second" });

    expect(debug).toHaveBeenNthCalledWith(1, "[Bot] Assistant completion queued", expect.objectContaining({ messageId: "m1", textLength: 5, version: 1 }));
    expect(debug).toHaveBeenNthCalledWith(2, "[Bot] Assistant completion overwritten", expect.objectContaining({ messageId: "m1", textLength: 8, version: 2 }));
    expect(debug).toHaveBeenNthCalledWith(3, "[Bot] Assistant completion queued", expect.objectContaining({ messageId: "m2", textLength: 6, version: 3 }));
    debug.mockRestore();
  });
});
