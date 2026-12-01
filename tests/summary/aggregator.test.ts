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
  it("continues aggregating when the metadata observer throws", () => {
    const onMetadata = vi.fn(() => {
      throw new Error("observer failure");
    });
    const onTokens = vi.fn();
    summaryAggregator.setOnMetadataObservation(onMetadata);
    summaryAggregator.setOnTokens(onTokens);
    summaryAggregator.setSession("root");

    expect(() => summaryAggregator.processEvent({ id: "throwing-observer", created: Date.now(), type: "session.step.ended", durable,
      data: { sessionID: "root", assistantMessageID: "msg", cost: 0, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } } })).not.toThrow();
    expect(onTokens).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    summaryAggregator.clear();
    summaryAggregator.setOnMetadataObservation(() => {});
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

  it("replays a completion callback when an already completed assistant ID is observed again", async () => {
    // Given: a tracked assistant message that has already completed once.
    vi.useFakeTimers();
    const onComplete = vi.fn();
    summaryAggregator.setOnComplete(onComplete);
    summaryAggregator.setSession("session-1");
    // When: the same stable assistant ID arrives again after its aggregate was removed.
    summaryAggregator.processEvent(textDelta("session-1", "message-1", "Hello"));
    summaryAggregator.processEvent(textEnded("session-1", "message-1", "Hello"));
    await vi.advanceTimersByTimeAsync(100);
    summaryAggregator.processEvent(textDelta("session-1", "message-1", "Hello"));
    summaryAggregator.processEvent(textEnded("session-1", "message-1", "Hello"));
    await vi.advanceTimersByTimeAsync(100);
    // Then: the completion event can be reconciled again and delivery dedupe owns uniqueness.
    expect(onComplete).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("clears in-flight assistant messages without altering committed completions", async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    summaryAggregator.setOnComplete(onComplete);
    summaryAggregator.setSession("session-1");
    summaryAggregator.processEvent(textDelta("session-1", "message-1", "A"));
    summaryAggregator.processEvent(textEnded("session-1", "message-1", "A"));
    await vi.advanceTimersByTimeAsync(100);
    summaryAggregator.clear();
    expect(onComplete).toHaveBeenCalledOnce();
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
      data: { sessionID: "session-1", assistantMessageID: "message-1", id: "call-2", error: { type: "tool_error", message: "failed" }, executed: true },
    };
    summaryAggregator.processEvent(inputStarted);
    summaryAggregator.processEvent(called);
    summaryAggregator.processEvent(success);
    summaryAggregator.processEvent({ ...inputStarted, id: "evt-tool-start-2", data: { ...inputStarted.data, id: "call-2" } });
    summaryAggregator.processEvent({ ...called, id: "evt-tool-called-2", data: { ...called.data, id: "call-2" } });
    summaryAggregator.processEvent(failed);

    expect(onTool.mock.calls.map(([tool]) => tool.state.status)).toEqual(["running", "completed", "running", "error"]);
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ tool: "bash", input: { command: "pwd" } }));
  });

  it("does not retain V2 tool calls after a terminal event", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession("session-1");
    const started: EventOf<"session.tool.input.started"> = {
      id: "tool-start", created: Date.now(), type: "session.tool.input.started", durable,
      data: { sessionID: "session-1", assistantMessageID: "message", id: "call", name: "bash" },
    };
    const succeeded: EventOf<"session.tool.success"> = {
      id: "tool-success", created: Date.now(), type: "session.tool.success", durable: { ...durable, version: 2 },
      data: { sessionID: "session-1", assistantMessageID: "message", id: "call", content: [{ type: "text", text: "ok" }], executed: true },
    };
    const failed: EventOf<"session.tool.failed"> = {
      id: "tool-failed", created: Date.now(), type: "session.tool.failed", durable: { ...durable, version: 2 },
      data: { sessionID: "session-1", assistantMessageID: "message", id: "call", error: { type: "tool_error", message: "late" }, executed: true },
    };

    summaryAggregator.processEvent(started);
    summaryAggregator.processEvent(succeeded);
    summaryAggregator.processEvent(failed);

    expect(onTool.mock.calls.map(([tool]) => tool.state.status)).toEqual(["completed"]);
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

  it("treats execution.succeeded as session completion when no idle event arrives", () => {
    const onIdle = vi.fn();
    summaryAggregator.setOnSessionIdle(onIdle);
    summaryAggregator.setSession("session-1");
    const succeeded: EventOf<"session.execution.succeeded"> = {
      id: "evt-succeeded", created: Date.now(), type: "session.execution.succeeded", durable,
      data: { sessionID: "session-1" },
    };
    summaryAggregator.processEvent(succeeded);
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
      data: { form: { id: "form-1", sessionID: "session-1", title: "Choose", fields: [{ type: "string", key: "choice", options: [{ label: "One", value: "one" }] }] } },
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

  it("bridges permission and form requests of a tracked subagent session and resolves its root route", () => {
    const onQuestion = vi.fn();
    const onPermission = vi.fn();
    summaryAggregator.setOnQuestion(onQuestion);
    summaryAggregator.setOnPermission(onPermission);
    summaryAggregator.setSession("parent");
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } });
    summaryAggregator.processEvent({ id: "child-permission", created: Date.now(), type: "permission.asked", data: { id: "permission-child", sessionID: "child", action: "external_directory", resources: ["/etc/*"] } });
    summaryAggregator.processEvent({ id: "child-form", created: Date.now(), type: "form.created", data: { form: { id: "form-child", sessionID: "child", title: "Choose", fields: [{ type: "string", key: "choice", options: [{ label: "One", value: "one" }] }] } } });
    summaryAggregator.processEvent({ id: "foreign-permission", created: Date.now(), type: "permission.asked", data: { id: "permission-foreign", sessionID: "foreign", action: "bash", resources: ["ls"] } });

    expect(onPermission).toHaveBeenCalledTimes(1);
    expect(onPermission).toHaveBeenCalledWith(expect.objectContaining({ id: "permission-child", sessionID: "child" }));
    expect(onQuestion).toHaveBeenCalledWith("child", expect.any(Array), "form-child");
    expect(summaryAggregator.getRootSessionRoute({ serverId: "default", sessionId: "child" })).toEqual({ serverId: "default", sessionId: "parent" });
    expect(summaryAggregator.getRootSessionRoute({ serverId: "default", sessionId: "foreign" })).toBeNull();
  });

  it("reports server-side interruptions but not user aborts", () => {
    const onError = vi.fn();
    summaryAggregator.setOnSessionError(onError);
    summaryAggregator.setSession("session-1");
    summaryAggregator.processEvent({ id: "user-interrupt", created: Date.now(), type: "session.execution.interrupted", durable, data: { sessionID: "session-1", reason: "user" } });
    expect(onError).not.toHaveBeenCalled();

    summaryAggregator.processEvent({ id: "shutdown-interrupt", created: Date.now(), type: "session.execution.interrupted", durable, data: { sessionID: "session-1", reason: "shutdown" } });
    expect(onError).toHaveBeenCalledWith("session-1", expect.stringContaining("shutdown"));
  });

  it("dispatches V2 permission.replied with session and request ids", () => {
    const onReplied = vi.fn();
    summaryAggregator.setOnPermissionReplied(onReplied);
    const replied: EventOf<"permission.replied"> = {
      id: "evt-replied", created: Date.now(), type: "permission.replied",
      data: { sessionID: "session-1", requestID: "permission-1", reply: "once" },
    };

    summaryAggregator.processEvent(replied);
    summaryAggregator.processEvent(replied, { serverId: "server-2" });

    expect(onReplied).toHaveBeenNthCalledWith(1, { sessionID: "session-1", requestID: "permission-1" });
    expect(onReplied).toHaveBeenNthCalledWith(
      2,
      { sessionID: "session-1", requestID: "permission-1" },
      { serverId: "server-2", sessionId: "session-1" },
    );
  });

  it("dispatches V2 form.replied and form.cancelled as question closed", () => {
    const onClosed = vi.fn();
    summaryAggregator.setOnQuestionClosed(onClosed);
    const replied: EventOf<"form.replied"> = {
      id: "evt-form-replied", created: Date.now(), type: "form.replied",
      data: { id: "form-1", sessionID: "session-1", answer: {} },
    };
    const cancelled: EventOf<"form.cancelled"> = {
      id: "evt-form-cancelled", created: Date.now(), type: "form.cancelled",
      data: { id: "form-2", sessionID: "session-1" },
    };

    summaryAggregator.processEvent(replied);
    summaryAggregator.processEvent(cancelled, { serverId: "server-2" });

    expect(onClosed).toHaveBeenNthCalledWith(1, { sessionID: "session-1", formID: "form-1", reason: "replied" });
    expect(onClosed).toHaveBeenNthCalledWith(
      2,
      { sessionID: "session-1", formID: "form-2", reason: "cancelled" },
      { serverId: "server-2", sessionId: "session-1" },
    );
  });

  it("preserves every V2 form field and option for the question bridge", () => {
    const onQuestion = vi.fn();
    summaryAggregator.setOnQuestion(onQuestion);
    summaryAggregator.setSession("session-1");
    const form: EventOf<"form.created"> = {
      id: "evt-form-fields", created: Date.now(), type: "form.created",
      data: {
        form: {
          id: "form-fields", sessionID: "session-1", title: "Configuration",
          fields: [
            { type: "string", key: "name", title: "Name", description: "Project name", placeholder: "my-project", options: [{ label: "Default", value: "default", description: "Use default" }], custom: true },
            { type: "number", key: "ratio", title: "Ratio", description: "Decimal value" },
            { type: "integer", key: "count", title: "Count" },
            { type: "boolean", key: "enabled", title: "Enable feature" },
            { type: "multiselect", key: "targets", title: "Targets", options: [{ label: "Linux", value: "linux", description: "Linux target" }, { label: "macOS", value: "macos" }], custom: true },
            { type: "external", key: "docs", title: "Documentation", description: "Read this first", url: "https://example.test/docs" },
          ],
        },
      },
    };

    summaryAggregator.processEvent(form);

    expect(onQuestion).toHaveBeenCalledWith("session-1", [
      expect.objectContaining({ key: "name", protocol: "value", type: "string", question: "Project name", header: "Name", placeholder: "my-project", options: [{ label: "Default", description: "Use default", value: "default" }], custom: true }),
      expect.objectContaining({ key: "ratio", protocol: "value", type: "number", question: "Decimal value", header: "Ratio", options: [] }),
      expect.objectContaining({ key: "count", protocol: "value", type: "integer", question: "Count", header: "Count", options: [] }),
      expect.objectContaining({ key: "enabled", protocol: "value", type: "boolean", question: "Enable feature", header: "Enable feature", options: [] }),
      expect.objectContaining({ key: "targets", protocol: "value", type: "multiselect", question: "Targets", header: "Targets", options: [{ label: "Linux", description: "Linux target", value: "linux" }, { label: "macOS", description: "", value: "macos" }], multiple: true, custom: true }),
      expect.objectContaining({ key: "docs", protocol: "value", type: "external", question: "Read this first", header: "Documentation", options: [], url: "https://example.test/docs" }),
    ], "form-fields");
  });

  it("preserves V2 field visibility, conditions, and typed defaults at the bridge", () => {
    const onQuestion = vi.fn();
    summaryAggregator.setOnQuestion(onQuestion);
    summaryAggregator.setSession("session-1");

    summaryAggregator.processEvent({
      id: "evt-form-validation", created: Date.now(), type: "form.created",
      data: { form: { id: "form-validation", sessionID: "session-1", title: "Validation", fields: [
        { type: "string", key: "email", format: "email", default: "user@example.test", hidden: true },
        { type: "integer", key: "count", default: 2, when: [{ key: "enabled", op: "eq", value: true }] },
        { type: "string", key: "safe", pattern: "^[a-z]+$" },
        { type: "string", key: "unsafe", pattern: "^(a+)+$" },
      ] } },
    });

    expect(onQuestion).toHaveBeenCalledWith("session-1", [
      expect.objectContaining({ key: "email", format: "email", default: "user@example.test", hidden: true }),
      expect.objectContaining({ key: "count", default: 2, when: [{ key: "enabled", op: "eq", value: true }] }),
      expect.objectContaining({ key: "safe", pattern: "^[a-z]+$", patternInvalid: false }),
      expect.objectContaining({ key: "unsafe", pattern: "^(a+)+$", patternInvalid: true }),
    ], "form-validation");
  });

  it("marks V2 form questions for value-based reply protocol", () => {
    const onQuestion = vi.fn();
    summaryAggregator.setOnQuestion(onQuestion);
    summaryAggregator.setSession("session-1");

    const form: EventOf<"form.created"> = {
      id: "evt-form-protocol", created: Date.now(), type: "form.created",
      data: {
        form: {
          id: "form-values", sessionID: "session-1", title: "Choose",
          fields: [{ type: "multiselect", key: "targets", options: [{ label: "Linux", value: "linux" }, { label: "macOS", value: "macos" }] }],
        },
      },
    };

    summaryAggregator.processEvent(form);

    expect(onQuestion).toHaveBeenCalledWith("session-1", [
      expect.objectContaining({ key: "targets", protocol: "value", multiple: true }),
    ], "form-values");
  });

  it("routes V2 retries and idle callbacks to the originating non-default server", () => {
    const onRetry = vi.fn();
    const onIdle = vi.fn();
    summaryAggregator.setOnSessionRetry(onRetry);
    summaryAggregator.setOnSessionIdle(onIdle);
    summaryAggregator.setSession({ serverId: "server-a", sessionId: "shared" });
    summaryAggregator.setSession({ serverId: "server-b", sessionId: "shared" });
    const retry: EventOf<"session.retry.scheduled"> = {
      id: "evt-routed-retry", created: Date.now(), type: "session.retry.scheduled", durable,
      data: { sessionID: "shared", assistantMessageID: "message", attempt: 1, at: 42, error: { type: "provider", message: "retry" } },
    };
    const idle: EventOf<"session.idle"> = {
      id: "evt-routed-idle", created: Date.now(), type: "session.idle", data: { sessionID: "shared" },
    };

    summaryAggregator.processEvent(retry, { serverId: "server-a" });
    summaryAggregator.processEvent(retry, { serverId: "server-b" });
    summaryAggregator.processEvent(idle, { serverId: "server-a" });
    summaryAggregator.processEvent(idle, { serverId: "server-b" });

    expect(onRetry).toHaveBeenCalledWith({ sessionId: "shared", attempt: 1, message: "retry", next: 42, route: { serverId: "server-a", sessionId: "shared" } });
    expect(onRetry).toHaveBeenCalledWith({ sessionId: "shared", attempt: 1, message: "retry", next: 42, route: { serverId: "server-b", sessionId: "shared" } });
    expect(onIdle).toHaveBeenCalledWith("shared", { serverId: "server-a", sessionId: "shared" });
    expect(onIdle).toHaveBeenCalledWith("shared", { serverId: "server-b", sessionId: "shared" });
  });

  it("emits V2 file attachments and pinned changes only for completed file mutation tools", () => {
    const onToolFile = vi.fn();
    const onFileChange = vi.fn();
    summaryAggregator.setOnToolFile(onToolFile);
    summaryAggregator.setOnFileChange(onFileChange);
    summaryAggregator.setSession("session-1");
    const processTool = (name: string, id: string, input: Record<string, unknown>, metadata?: Record<string, unknown>): void => {
      summaryAggregator.processEvent({ id: `${id}-started`, created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "session-1", assistantMessageID: "message", id, name } });
      summaryAggregator.processEvent({ id: `${id}-called`, created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "session-1", assistantMessageID: "message", id, input, executed: true } });
      summaryAggregator.processEvent({ id: `${id}-success`, created: Date.now(), type: "session.tool.success", durable: { ...durable, version: 2 }, data: { sessionID: "session-1", assistantMessageID: "message", id, content: [{ type: "text", text: "ok" }], ...(metadata ? { metadata } : {}), executed: true } });
    };

    processTool("write", "write", { filePath: "src/new.ts", content: "const newFile = true;" });
    processTool("edit", "edit", { filePath: "src/edit.ts" }, { filediff: { file: "src/edit.ts", additions: 1, deletions: 1 }, diff: "-old\n+new" });
    processTool("apply_patch", "patch", { patchText: "*** Begin Patch\n*** Update File: src/patch.ts\n@@\n-old\n+new\n*** End Patch" });
    processTool("bash", "bash", { command: "pwd" });

    expect(onToolFile.mock.calls.map(([info]) => info.tool)).toEqual(["write", "edit", "apply_patch"]);
    expect(onFileChange.mock.calls.map(([change]) => change)).toEqual([
      { file: "src/new.ts", additions: 1, deletions: 0 },
      { file: "src/edit.ts", additions: 1, deletions: 1 },
      { file: "src/patch.ts", additions: 1, deletions: 1 },
    ]);
  });

  it("emits separate attachment and pinned change for every apply_patch file section", () => {
    const onToolFile = vi.fn();
    const onFileChange = vi.fn();
    summaryAggregator.setOnToolFile(onToolFile);
    summaryAggregator.setOnFileChange(onFileChange);
    summaryAggregator.setSession("session-1");
    const patchText = "*** Begin Patch\n*** Update File: src/one.ts\n@@\n-oldOne\n+newOne\n*** Add File: src/two.ts\n+newTwo\n*** End Patch";

    summaryAggregator.processEvent({ id: "patch-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "patch", name: "apply_patch" } });
    summaryAggregator.processEvent({ id: "patch-called", created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "patch", input: { patchText }, executed: true } });
    summaryAggregator.processEvent({ id: "patch-success", created: Date.now(), type: "session.tool.success", durable: { ...durable, version: 2 }, data: { sessionID: "session-1", assistantMessageID: "message", id: "patch", content: [{ type: "text", text: "ok" }], executed: true } });

    expect(onToolFile.mock.calls.map(([info]) => [info.fileData.filename, info.fileData.buffer.toString("utf8")])).toEqual([
      ["edit_one.ts.txt", expect.stringContaining("- oldOne\n+ newOne")],
      ["edit_two.ts.txt", expect.stringContaining("+ newTwo")],
    ]);
    expect(onFileChange.mock.calls.map(([change]) => change)).toEqual([
      { file: "src/one.ts", additions: 1, deletions: 1 },
      { file: "src/two.ts", additions: 1, deletions: 0 },
    ]);
  });

  it("enriches V2 task tool subagent metadata", () => {
    const onSubagent = vi.fn();
    summaryAggregator.setOnSubagent(onSubagent);
    summaryAggregator.setSession("parent");
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } });
    summaryAggregator.processEvent({ id: "task-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", name: "task" } });
    summaryAggregator.processEvent({ id: "task-called", created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", input: { description: "Review code", prompt: "Inspect the migration", subagent_type: "reviewer" }, executed: true } });

    expect(onSubagent).toHaveBeenLastCalledWith("parent", [
      expect.objectContaining({ sessionId: "child", description: "Review code", prompt: "Inspect the migration", agent: "reviewer" }),
    ]);
  });

  it("hydrates one child card with task metadata when the task call arrives before session creation", () => {
    const onSubagent = vi.fn();
    summaryAggregator.setOnSubagent(onSubagent);
    summaryAggregator.setSession("parent");

    summaryAggregator.processEvent({ id: "task-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", name: "task" } });
    summaryAggregator.processEvent({ id: "task-called", created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", input: { description: "Review code", prompt: "Inspect the migration", subagent_type: "reviewer", command: "review" }, executed: true } });
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child title" } });

    expect(onSubagent).toHaveBeenLastCalledWith("parent", [
      expect.objectContaining({ sessionId: "child", description: "Child title", prompt: "Inspect the migration", agent: "reviewer", command: "review" }),
    ]);
    expect(onSubagent.mock.calls.at(-1)?.[1]).toHaveLength(1);
  });

  it("applies task metadata once when called, terminal, then child creation arrive", () => {
    const onSubagent = vi.fn();
    summaryAggregator.setOnSubagent(onSubagent);
    summaryAggregator.setSession("parent");

    summaryAggregator.processEvent({ id: "task-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", name: "task" } });
    summaryAggregator.processEvent({ id: "task-called", created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", input: { description: "Review code", prompt: "Inspect the migration", subagent_type: "reviewer" }, executed: true } });
    summaryAggregator.processEvent({ id: "task-success", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "parent", assistantMessageID: "message", id: "task", content: [{ type: "text", text: "ok" }], executed: true } });
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } });

    expect(onSubagent).toHaveBeenLastCalledWith("parent", [
      expect.objectContaining({ sessionId: "child", description: "Child", prompt: "Inspect the migration", agent: "reviewer" }),
    ]);
    expect(onSubagent.mock.calls.at(-1)?.[1]).toHaveLength(1);
  });

  it("clears V2 tool calls when execution fails", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession("session-1");
    summaryAggregator.processEvent({ id: "tool-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", name: "bash" } });
    summaryAggregator.processEvent({ id: "execution-failed", created: Date.now(), type: "session.execution.failed", durable, data: { sessionID: "session-1", error: { type: "provider", message: "unavailable" } } });
    summaryAggregator.processEvent({ id: "late-tool-success", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", content: [], executed: true } });

    expect(onTool).not.toHaveBeenCalled();
  });

  it("clears V2 tool calls only for the supplied route", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession({ serverId: "server-a", sessionId: "shared" });
    summaryAggregator.setSession({ serverId: "server-b", sessionId: "shared" });
    const started: EventOf<"session.tool.input.started"> = { id: "tool-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "shared", assistantMessageID: "message", id: "tool", name: "bash" } };
    const called: EventOf<"session.tool.called"> = { id: "tool-called", created: Date.now(), type: "session.tool.called", durable, data: { sessionID: "shared", assistantMessageID: "message", id: "tool", input: { command: "pwd" }, executed: true } };

    summaryAggregator.processEvent(started, { serverId: "server-a" });
    summaryAggregator.processEvent(started, { serverId: "server-b" });
    summaryAggregator.processEvent(called, { serverId: "server-b" });
    summaryAggregator.clearSession({ serverId: "server-a", sessionId: "shared" });
    summaryAggregator.processEvent({ id: "tool-success", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "shared", assistantMessageID: "message", id: "tool", content: [], executed: true } }, { serverId: "server-b" });

    expect(onTool).toHaveBeenCalledTimes(2);
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ route: { serverId: "server-b", sessionId: "shared" } }));
  });

  it("clears V2 calls for every descendant without affecting another server", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession({ serverId: "server-a", sessionId: "parent" });
    summaryAggregator.setSession({ serverId: "server-b", sessionId: "parent" });
    summaryAggregator.processEvent({ id: "child-a", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } }, { serverId: "server-a" });
    summaryAggregator.processEvent({ id: "child-b", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } }, { serverId: "server-b" });
    summaryAggregator.processEvent({ id: "grandchild-a", created: Date.now(), type: "session.created", durable, data: { sessionID: "grandchild", parentID: "child", title: "Grandchild" } }, { serverId: "server-a" });
    summaryAggregator.processEvent({ id: "grandchild-b", created: Date.now(), type: "session.created", durable, data: { sessionID: "grandchild", parentID: "child", title: "Grandchild" } }, { serverId: "server-b" });
    const started: EventOf<"session.tool.input.started"> = { id: "tool-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "child", assistantMessageID: "message", id: "tool", name: "bash" } };
    summaryAggregator.processEvent(started, { serverId: "server-a" });
    summaryAggregator.processEvent(started, { serverId: "server-b" });
    summaryAggregator.processEvent({ ...started, id: "grandchild-tool-start", data: { ...started.data, sessionID: "grandchild" } }, { serverId: "server-a" });
    summaryAggregator.processEvent({ ...started, id: "grandchild-tool-start-b", data: { ...started.data, sessionID: "grandchild" } }, { serverId: "server-b" });

    summaryAggregator.clearSession({ serverId: "server-a", sessionId: "parent" });
    summaryAggregator.processEvent({ id: "late-a", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "child", assistantMessageID: "message", id: "tool", content: [{ type: "text", text: "ok" }], executed: true } }, { serverId: "server-a" });
    summaryAggregator.processEvent({ id: "success-b", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "child", assistantMessageID: "message", id: "tool", content: [{ type: "text", text: "ok" }], executed: true } }, { serverId: "server-b" });
    summaryAggregator.processEvent({ id: "late-grandchild-a", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "grandchild", assistantMessageID: "message", id: "tool", content: [{ type: "text", text: "ok" }], executed: true } }, { serverId: "server-a" });
    summaryAggregator.processEvent({ id: "success-grandchild-b", created: Date.now(), type: "session.tool.success", durable, data: { sessionID: "grandchild", assistantMessageID: "message", id: "tool", content: [{ type: "text", text: "ok" }], executed: true } }, { serverId: "server-b" });

    expect(onTool).toHaveBeenCalledTimes(2);
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ route: { serverId: "server-b", sessionId: "child" } }));
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ route: { serverId: "server-b", sessionId: "grandchild" } }));
  });

  it("interrupts the root without a subsequent typing callback and terminates children", () => {
    vi.useFakeTimers();
    const onTyping = vi.fn();
    const onComplete = vi.fn();
    const onSubagent = vi.fn();
    summaryAggregator.setOnTypingIndicator(onTyping);
    summaryAggregator.setOnComplete(onComplete);
    summaryAggregator.setOnSubagent(onSubagent);
    summaryAggregator.setSession("parent");
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child" } });
    summaryAggregator.processEvent(textDelta("parent", "message", "Working"));
    summaryAggregator.processEvent(textEnded("parent", "message", "Working"));
    summaryAggregator.processEvent({ id: "interrupted", created: Date.now(), type: "session.execution.interrupted", durable, data: { sessionID: "parent", reason: "user" } });
    summaryAggregator.processEvent({ id: "child-interrupted", created: Date.now(), type: "session.execution.interrupted", durable, data: { sessionID: "child", reason: "user" } });
    vi.advanceTimersByTime(4000);

    expect(onTyping).toHaveBeenCalledTimes(1);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onSubagent).toHaveBeenLastCalledWith("parent", [expect.objectContaining({ sessionId: "child", status: "error", terminalMessage: "user" })]);
    vi.useRealTimers();
  });

  it("restores child terminal state and stops typing when V2 execution fails", () => {
    vi.useFakeTimers();
    const onSubagent = vi.fn();
    const onTyping = vi.fn();
    summaryAggregator.setOnSubagent(onSubagent);
    summaryAggregator.setOnTypingIndicator(onTyping);
    summaryAggregator.setSession("parent");
    summaryAggregator.processEvent({ id: "child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "child", parentID: "parent", title: "Child (@build subagent)" } });
    summaryAggregator.processEvent({ id: "child-tool", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "child", assistantMessageID: "message", id: "tool", name: "bash" } });
    summaryAggregator.processEvent({ id: "child-idle", created: Date.now(), type: "session.idle", data: { sessionID: "child" } });
    summaryAggregator.processEvent({ id: "failed-child-created", created: Date.now(), type: "session.created", durable, data: { sessionID: "failed-child", parentID: "parent", title: "Failed child" } });
    summaryAggregator.processEvent({ id: "failed-child-tool", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "failed-child", assistantMessageID: "message", id: "failed-tool", name: "bash" } });
    summaryAggregator.processEvent({ id: "failed-child", created: Date.now(), type: "session.execution.failed", durable, data: { sessionID: "failed-child", error: { type: "provider", message: "child unavailable" } } });
    summaryAggregator.processEvent(textDelta("parent", "parent-message", "Working"));
    summaryAggregator.processEvent({ id: "parent-failed", created: Date.now(), type: "session.execution.failed", durable, data: { sessionID: "parent", error: { type: "provider", message: "unavailable" } } });

    expect(onSubagent).toHaveBeenLastCalledWith("parent", [
      expect.objectContaining({ sessionId: "child", status: "completed", currentTool: undefined }),
      expect.objectContaining({ sessionId: "failed-child", status: "error", terminalMessage: "child unavailable" }),
    ]);
    expect(onTyping).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4000);
    expect(onTyping).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("uses input-ended JSON and progress metadata when called is absent before a terminal tool event", () => {
    const onTool = vi.fn();
    summaryAggregator.setOnTool(onTool);
    summaryAggregator.setSession("session-1");
    summaryAggregator.processEvent({ id: "tool-start", created: Date.now(), type: "session.tool.input.started", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", name: "bash" } });
    summaryAggregator.processEvent({ id: "tool-delta", created: Date.now(), type: "session.tool.input.delta", data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", delta: "{\"command\":\"p" } });
    summaryAggregator.processEvent({ id: "tool-ended", created: Date.now(), type: "session.tool.input.ended", durable, data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", text: "{\"command\":\"pwd\"}" } });
    summaryAggregator.processEvent({ id: "tool-progress", created: Date.now(), type: "session.tool.progress", data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", metadata: { title: "Running pwd" } } });
    summaryAggregator.processEvent({ id: "tool-success", created: Date.now(), type: "session.tool.success", durable: { ...durable, version: 2 }, data: { sessionID: "session-1", assistantMessageID: "message", id: "tool", content: [{ type: "text", text: "ok" }], executed: true } });

    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ state: expect.objectContaining({ status: "completed", input: { command: "pwd" } }) }));
    expect(onTool).toHaveBeenCalledWith(expect.objectContaining({ state: expect.objectContaining({ status: "running", metadata: { title: "Running pwd" } }) }));
  });
});
