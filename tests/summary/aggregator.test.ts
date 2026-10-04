import { beforeEach, describe, expect, it, vi } from "vitest";
import type { V2Event } from "@opencode/client";
import { summaryAggregator } from "../../src/summary/aggregator.js";

type EventOf<Type extends V2Event["type"]> = Extract<V2Event, { type: Type }>;

const durable = { aggregateID: "aggregate-1", seq: 1, version: 1 } as const;

function textDelta(sessionID: string, assistantMessageID: string, delta: string): EventOf<"session.text.delta"> {
  return {
    id: "evt-text-delta",
    created: Date.now(),
    type: "session.text.delta",
    data: { sessionID, assistantMessageID, ordinal: 0, delta },
  };
}

function textEnded(sessionID: string, assistantMessageID: string, text: string): EventOf<"session.text.ended"> {
  return {
    id: "evt-text-ended",
    created: Date.now(),
    type: "session.text.ended",
    durable,
    data: { sessionID, assistantMessageID, ordinal: 0, text },
  };
}

describe("summary/aggregator V2 events", () => {
  beforeEach(() => {
    summaryAggregator.clear();
    summaryAggregator.setOnCleared(() => {});
    summaryAggregator.setOnComplete(() => {});
    summaryAggregator.setOnMessageUpdated(() => {});
    summaryAggregator.setOnTool(() => {});
    summaryAggregator.setOnToolFile(() => {});
    summaryAggregator.setOnThinking(() => {});
    summaryAggregator.setOnSessionIdle(() => {});
    summaryAggregator.setOnSessionError(() => {});
    summaryAggregator.setOnSessionRetry(() => {});
    summaryAggregator.setOnQuestion(() => {});
    summaryAggregator.setOnPermission(() => {});
  });

  it("streams text deltas and delivers the final text when text ends", async () => {
    vi.useFakeTimers();
    const onMessageUpdated = vi.fn();
    const onComplete = vi.fn();
    summaryAggregator.setOnMessageUpdated(onMessageUpdated);
    summaryAggregator.setOnComplete(onComplete);
    summaryAggregator.setSession("session-1");

    summaryAggregator.processEvent(textDelta("session-1", "message-1", "Hello"));
    summaryAggregator.processEvent(textDelta("session-1", "message-1", " world"));
    summaryAggregator.processEvent(textEnded("session-1", "message-1", "Hello world"));
    await vi.advanceTimersByTimeAsync(100);

    expect(onMessageUpdated.mock.calls).toEqual([
      ["session-1", "message-1", "Hello"],
      ["session-1", "message-1", "Hello world"],
    ]);
    expect(onComplete).toHaveBeenCalledWith("session-1", "message-1", "Hello world");
    vi.useRealTimers();
  });

  it("keeps same-session messages isolated by server route", async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    summaryAggregator.setOnComplete(onComplete);
    summaryAggregator.setSession({ serverId: "server-a", sessionId: "shared" });
    summaryAggregator.setSession({ serverId: "server-b", sessionId: "shared" });

    for (const [serverId, content] of [["server-a", "A"], ["server-b", "B"]] as const) {
      summaryAggregator.processEvent(textDelta("shared", "message", content), { serverId });
      summaryAggregator.processEvent(textEnded("shared", "message", content), { serverId });
    }
    await vi.advanceTimersByTimeAsync(100);

    expect(onComplete).toHaveBeenCalledWith("shared", "message", "A", { serverId: "server-a", sessionId: "shared" });
    expect(onComplete).toHaveBeenCalledWith("shared", "message", "B", { serverId: "server-b", sessionId: "shared" });
    vi.useRealTimers();
  });

  it("reports reasoning once for a streamed assistant message", () => {
    const onThinking = vi.fn();
    summaryAggregator.setOnThinking(onThinking);
    summaryAggregator.setSession("session-1");
    const event: EventOf<"session.reasoning.delta"> = {
      id: "evt-reasoning", created: Date.now(), type: "session.reasoning.delta",
      data: { sessionID: "session-1", assistantMessageID: "message-1", ordinal: 0, delta: "Thinking" },
    };
    summaryAggregator.processEvent(event);
    summaryAggregator.processEvent(event);
    expect(onThinking).toHaveBeenCalledTimes(1);
    expect(onThinking).toHaveBeenCalledWith("session-1");
  });

  it("emits tool running, success, and failure lifecycle updates", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession("session-1");
    const inputStarted: EventOf<"session.tool.input.started"> = {
      id: "evt-tool-start", created: Date.now(), type: "session.tool.input.started", durable,
      data: { sessionID: "session-1", assistantMessageID: "message-1", id: "call-1", name: "bash" },
    };
    const called: EventOf<"session.tool.called"> = {
      id: "evt-tool-called", created: Date.now(), type: "session.tool.called", durable,
      data: { sessionID: "session-1", assistantMessageID: "message-1", id: "call-1", input: { command: "pwd" }, executed: true },
    };
    const success: EventOf<"session.tool.success"> = {
      id: "evt-tool-success", created: Date.now(), type: "session.tool.success", durable: { ...durable, version: 2 },
      data: { sessionID: "session-1", assistantMessageID: "message-1", id: "call-1", content: [{ type: "text", text: "ok" }], executed: true },
    };
    const failed: EventOf<"session.tool.failed"> = {
      id: "evt-tool-failed", created: Date.now(), type: "session.tool.failed", durable: { ...durable, version: 2 },
      data: { sessionID: "session-1", assistantMessageID: "message-1", id: "call-1", error: { type: "tool_error", message: "failed" }, executed: true },
    };
    summaryAggregator.processEvent(inputStarted);
    summaryAggregator.processEvent(called);
    summaryAggregator.processEvent(success);
    summaryAggregator.processEvent(failed);

    expect(onTool.mock.calls.map(([tool]) => tool.state.status)).toEqual(["running", "completed", "error"]);
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ tool: "bash", input: { command: "pwd" } }));
  });

  it("bridges execution failures, retry scheduling, and idle", () => {
    const onError = vi.fn();
    const onRetry = vi.fn();
    const onIdle = vi.fn();
    summaryAggregator.setOnSessionError(onError);
    summaryAggregator.setOnSessionRetry(onRetry);
    summaryAggregator.setOnSessionIdle(onIdle);
    summaryAggregator.setSession("session-1");
    const failure: EventOf<"session.execution.failed"> = {
      id: "evt-failure", created: Date.now(), type: "session.execution.failed", durable,
      data: { sessionID: "session-1", error: { type: "provider", message: "model unavailable" } },
    };
    const retry: EventOf<"session.retry.scheduled"> = {
      id: "evt-retry", created: Date.now(), type: "session.retry.scheduled", durable,
      data: { sessionID: "session-1", assistantMessageID: "message-1", attempt: 2, at: 1000, error: { type: "provider", message: "retry me" } },
    };
    const idle: EventOf<"session.idle"> = {
      id: "evt-idle", created: Date.now(), type: "session.idle", data: { sessionID: "session-1" },
    };
    summaryAggregator.processEvent(failure);
    summaryAggregator.processEvent(retry);
    summaryAggregator.processEvent(idle);
    expect(onError).toHaveBeenCalledWith("session-1", "model unavailable");
    expect(onRetry).toHaveBeenCalledWith({ sessionId: "session-1", attempt: 2, message: "retry me", next: 1000 });
    expect(onIdle).toHaveBeenCalledWith("session-1");
  });

  it("bridges V2 form and permission requests", () => {
    const onQuestion = vi.fn();
    const onPermission = vi.fn();
    summaryAggregator.setOnQuestion(onQuestion);
    summaryAggregator.setOnPermission(onPermission);
    summaryAggregator.setSession("session-1");
    const form: EventOf<"form.created"> = {
      id: "evt-form", created: Date.now(), type: "form.created",
      data: { form: { id: "form-1", sessionID: "session-1", title: "Choose", fields: [{ type: "select", key: "choice", options: [{ label: "One", value: "one" }] }] } },
    };
    const permission: EventOf<"permission.asked"> = {
      id: "evt-permission", created: Date.now(), type: "permission.asked",
      data: { id: "permission-1", sessionID: "session-1", action: "bash", resources: ["npm test"] },
    };
    summaryAggregator.processEvent(form);
    summaryAggregator.processEvent(permission);
    expect(onQuestion).toHaveBeenCalledWith("session-1", expect.any(Array), "form-1");
    expect(onPermission).toHaveBeenCalledWith(expect.objectContaining({ id: "permission-1", permission: "bash", patterns: ["npm test"] }));
  });
});
