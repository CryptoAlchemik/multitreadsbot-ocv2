import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduledTask } from "../../src/scheduled-task/types.js";

const mocked = vi.hoisted(() => ({
  createMock: vi.fn(),
  promptAsyncMock: vi.fn(),
  messagesMock: vi.fn(),
  statusMock: vi.fn(),
  abortMock: vi.fn(),
  deleteMock: vi.fn(),
  formListMock: vi.fn(),
  formCancelMock: vi.fn(),
  permissionListMock: vi.fn(),
  permissionReplyMock: vi.fn(),
  cleanupIgnoresMock: vi.fn(),
  registerIgnoreMock: vi.fn(),
  loggerWarnMock: vi.fn(),
  getClientForServerMock: vi.fn(),
}));

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      create: mocked.createMock,
      promptAsync: mocked.promptAsyncMock,
      messages: mocked.messagesMock,
      status: mocked.statusMock,
      abort: mocked.abortMock,
      delete: mocked.deleteMock,
    },
    permission: {
      request: { list: mocked.permissionListMock },
      reply: mocked.permissionReplyMock,
    },
  },
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../src/config.js", () => ({
  config: {
    bot: {
      scheduledTaskExecutionTimeoutMinutes: 120,
    },
  },
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: mocked.loggerWarnMock,
    error: vi.fn(),
  },
}));

vi.mock("../../src/scheduled-task/session-ignore.js", () => ({
  cleanupScheduledTaskSessionIgnores: mocked.cleanupIgnoresMock,
  registerScheduledTaskSessionIgnore: mocked.registerIgnoreMock,
}));

function createTask(partial: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: "task-1",
    serverId: "server-alt",
    kind: "once",
    projectId: "project-1",
    projectWorktree: "/repo/app",
    createdFromScopeKey: "-100123:77",
    agent: "build",
    model: {
      providerID: "openai",
      modelID: "gpt-5",
      variant: "default",
    },
    delivery: { chatId: -100123, threadId: 555 },
    scheduleText: "tomorrow at 12:00",
    scheduleSummary: "Tomorrow at 12:00",
    timezone: "UTC",
    prompt: "Send report",
    createdAt: "2026-03-16T09:00:00.000Z",
    nextRunAt: "2026-03-16T10:00:00.000Z",
    lastRunAt: null,
    runCount: 0,
    lastStatus: "idle",
    lastError: null,
    runAt: "2026-03-16T10:00:00.000Z",
    ...partial,
  } as ScheduledTask;
}

function createAssistantMessage(
  text: string,
  options: {
    completed?: boolean;
    error?: unknown;
    summary?: boolean;
    finish?: string;
    stepFinishReason?: string;
    parts?: Array<Record<string, unknown>>;
  } = {},
) {
  const generatedParts: Array<Record<string, unknown>> = [];
  if (text) {
    generatedParts.push({
      id: "part-1",
      sessionID: "session-1",
      messageID: "assistant-1",
      type: "text",
      text,
    });
  }
  if (options.stepFinishReason) {
    generatedParts.push({
      id: "finish-1",
      sessionID: "session-1",
      messageID: "assistant-1",
      type: "step-finish",
      reason: options.stepFinishReason,
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
    });
  }

  return {
    info: {
      id: "assistant-1",
      sessionID: "session-1",
      role: "assistant" as const,
      time: options.completed
        ? { created: Date.now(), completed: Date.now() }
        : { created: Date.now() },
      parentID: "user-1",
      modelID: "gpt-5",
      providerID: "openai",
      mode: "default",
      agent: "build",
      path: { cwd: "/repo/app", root: "/repo/app" },
      cost: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      error: options.error,
      summary: options.summary,
      finish: options.finish,
    },
    parts: options.parts ?? generatedParts,
  };
}

describe("scheduled-task/executor", () => {
  beforeEach(() => {
    mocked.createMock.mockReset();
    mocked.promptAsyncMock.mockReset();
    mocked.messagesMock.mockReset();
    mocked.statusMock.mockReset();
    mocked.abortMock.mockReset();
    mocked.deleteMock.mockReset();
    mocked.formListMock.mockReset();
    mocked.formCancelMock.mockReset();
    mocked.permissionListMock.mockReset();
    mocked.permissionReplyMock.mockReset();
    mocked.cleanupIgnoresMock.mockReset();
    mocked.registerIgnoreMock.mockReset();
    mocked.loggerWarnMock.mockReset();
    mocked.getClientForServerMock.mockReset();
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "server-alt",
      client: {
        session: {
          create: mocked.createMock,
          promptAsync: mocked.promptAsyncMock,
          messages: mocked.messagesMock,
          status: mocked.statusMock,
          abort: mocked.abortMock,
          delete: mocked.deleteMock,
          form: { list: mocked.formListMock, cancel: mocked.formCancelMock },
        },
        permission: {
          request: { list: mocked.permissionListMock },
          reply: mocked.permissionReplyMock,
        },
      },
    });
    mocked.formListMock.mockResolvedValue([]);
    mocked.formCancelMock.mockResolvedValue(undefined);
    mocked.permissionListMock.mockResolvedValue({ data: [] });
    mocked.permissionReplyMock.mockResolvedValue(undefined);
    mocked.abortMock.mockResolvedValue({ data: true, error: null });
    mocked.deleteMock.mockResolvedValue(undefined);
    mocked.cleanupIgnoresMock.mockResolvedValue(0);
    mocked.registerIgnoreMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts with promptAsync and polls until the assistant reply completes", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({
      data: [createAssistantMessage("Finished successfully", { completed: true })],
      error: null,
    });
    mocked.statusMock.mockResolvedValueOnce({
      data: { "session-1": { type: "busy" } },
      error: null,
    });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());
    await vi.advanceTimersByTimeAsync(2000);

    await expect(resultPromise).resolves.toMatchObject({
      taskId: "task-1",
      status: "success",
      resultText: "Finished successfully",
      errorMessage: null,
    });
    expect(mocked.promptAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionID: "session-1",
        directory: "/repo/app",
        agent: "build",
        variant: "default",
      }),
    );
    expect(mocked.statusMock).toHaveBeenCalledTimes(1);
    expect(mocked.messagesMock).toHaveBeenCalledTimes(2);
    expect(mocked.cleanupIgnoresMock).toHaveBeenCalledTimes(1);
    expect(mocked.registerIgnoreMock).toHaveBeenCalledWith("session-1");
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("server-alt");
  });

  it("re-reads messages after idle before returning the assistant result", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock
      .mockResolvedValueOnce({
        data: [createAssistantMessage("Partial output")],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [createAssistantMessage("Final completed output", { completed: true })],
        error: null,
      });
    mocked.statusMock.mockResolvedValueOnce({
      data: { "session-1": { type: "idle" } },
      error: null,
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Final completed output",
      errorMessage: null,
    });
    expect(mocked.messagesMock).toHaveBeenCalledTimes(2);
  });

  it("returns a helpful timeout message when promptAsync fails with timeout", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({
      data: undefined,
      error: new Error("Request timed out after 300000ms"),
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: expect.stringContaining("https://opencode.ai/docs/config/#models"),
    });
    expect(mocked.messagesMock).not.toHaveBeenCalled();
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("returns a helpful timeout message when assistant result contains a timeout error", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValueOnce({
      data: [
        createAssistantMessage("", {
          completed: true,
          error: { name: "APIError", data: { message: "Model request timed out" } },
        }),
      ],
      error: null,
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: expect.stringContaining("Check OpenCode model timeout settings"),
    });
  });

  it("fails when execution stays busy beyond the bot polling deadline", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValue({ data: [], error: null });
    mocked.statusMock.mockResolvedValue({
      data: { "session-1": { type: "busy" } },
      error: null,
    });

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-16T10:00:00.000Z"));

    const resultPromise = executeScheduledTask(createTask());
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000 + 2000);

    await expect(resultPromise).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: "Scheduled task exceeded bot execution timeout after 120 minutes.",
    });
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("treats an empty completed assistant reply as an execution error", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValue({
      data: [createAssistantMessage("", { completed: true, stepFinishReason: "stop" })],
      error: null,
    });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(1500);

    await expect(resultPromise).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: "Scheduled task returned an empty assistant response",
    });
    expect(mocked.messagesMock).toHaveBeenCalledTimes(4);
    expect(mocked.deleteMock).not.toHaveBeenCalled();
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Empty completed assistant response diagnostics",
      expect.objectContaining({
        taskId: "task-1",
        sessionId: "session-1",
        directory: "/repo/app",
        readCount: 4,
        assistantMessage: expect.objectContaining({
          completed: true,
          summary: false,
          finish: "stop",
          parts: [expect.objectContaining({ type: "step-finish", reason: "stop" })],
        }),
      }),
    );
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("Keeping temporary session for inspection"),
    );
  });

  it("re-reads an empty completed assistant reply before accepting late text", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock
      .mockResolvedValueOnce({
        data: [createAssistantMessage("", { completed: true })],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [createAssistantMessage("", { completed: true })],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [createAssistantMessage("", { completed: true })],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [createAssistantMessage("Late completed output", { completed: true })],
        error: null,
      });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(1500);

    await expect(resultPromise).resolves.toMatchObject({
      status: "success",
      resultText: "Late completed output",
      errorMessage: null,
    });
    expect(mocked.messagesMock).toHaveBeenCalledTimes(4);
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("waits for the final assistant response after completed tool-call turns", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    const toolCallTurn = createAssistantMessage("", {
      completed: true,
      stepFinishReason: "tool-calls",
    });

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock
      .mockResolvedValueOnce({ data: [toolCallTurn], error: null })
      .mockResolvedValueOnce({ data: [toolCallTurn], error: null })
      .mockResolvedValueOnce({ data: [toolCallTurn], error: null })
      .mockResolvedValueOnce({ data: [toolCallTurn], error: null })
      .mockResolvedValueOnce({
        data: [
          toolCallTurn,
          createAssistantMessage("SCHEDULED_TASK_FINAL_OK", {
            completed: true,
            stepFinishReason: "stop",
          }),
        ],
        error: null,
      });
    mocked.statusMock.mockResolvedValue({
      data: { "session-1": { type: "busy" } },
      error: null,
    });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(8000);

    await expect(resultPromise).resolves.toMatchObject({
      status: "success",
      resultText: "SCHEDULED_TASK_FINAL_OK",
      errorMessage: null,
    });
    expect(mocked.messagesMock).toHaveBeenCalledTimes(5);
    expect(mocked.statusMock).toHaveBeenCalledTimes(4);
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.loggerWarnMock).not.toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Empty completed assistant response diagnostics",
      expect.anything(),
    );
  });

  it("ignores technical summary assistant messages when finding the scheduled task result", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValueOnce({
      data: [
        createAssistantMessage("Real scheduled result", { completed: true }),
        createAssistantMessage("", { completed: true, summary: true }),
      ],
      error: null,
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Real scheduled result",
      errorMessage: null,
    });
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("fails, cancels, aborts, and cleans up when scheduled task requests a form", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.formListMock.mockResolvedValueOnce([
        {
          id: "form-1",
          sessionID: "session-1",
          fields: [],
        },
    ]);

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage:
        "Scheduled task requested an interactive question and cannot continue unattended.",
    });
    expect(mocked.formListMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.formCancelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      formID: "form-1",
    });
    expect(mocked.abortMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: "/repo/app",
    });
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.messagesMock).not.toHaveBeenCalled();
  });

  it("fails, rejects, aborts, and cleans up when scheduled task asks permission", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.permissionListMock.mockResolvedValueOnce({ data: [
        {
          id: "permission-1",
          sessionID: "session-1",
          action: "edit",
          resources: ["src/index.ts"],
          metadata: {},
          save: [],
        },
    ] });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage:
        "Scheduled task requested interactive permission and cannot continue unattended.",
    });
    expect(mocked.permissionReplyMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "permission-1",
      decision: "reject",
      message: "Scheduled task cannot continue because it requires interactive permission.",
    });
    expect(mocked.permissionListMock).toHaveBeenCalledWith();
    expect(mocked.abortMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: "/repo/app",
    });
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.messagesMock).not.toHaveBeenCalled();
  });

  it("continues polling when listing pending permissions fails", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.permissionListMock.mockRejectedValueOnce(new Error("V2 permissions rejected"));
    mocked.messagesMock.mockResolvedValueOnce({
      data: [createAssistantMessage("Done", { completed: true })],
      error: null,
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Done",
      errorMessage: null,
    });
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Failed to list pending permissions: sessionId=session-1",
      expect.any(Error),
    );
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("ignores pending interactive requests for other sessions", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.formListMock.mockResolvedValueOnce([
        {
          id: "form-1",
          sessionID: "other-session",
          fields: [],
        },
    ]);
    mocked.permissionListMock.mockResolvedValueOnce({ data: [
        {
          id: "permission-1",
          sessionID: "other-session",
          action: "edit",
          resources: ["src/index.ts"],
          metadata: {},
          save: [],
        },
    ] });
    mocked.messagesMock.mockResolvedValueOnce({
      data: [createAssistantMessage("Done", { completed: true })],
      error: null,
    });

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Done",
      errorMessage: null,
    });
    expect(mocked.formCancelMock).not.toHaveBeenCalled();
    expect(mocked.permissionReplyMock).not.toHaveBeenCalled();
    expect(mocked.abortMock).not.toHaveBeenCalled();
    expect(mocked.deleteMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("keeps the successful result even if temporary session cleanup fails", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.createMock.mockResolvedValueOnce({
      data: { id: "session-1", directory: "/repo/app", title: "Scheduled task run" },
      error: null,
    });
    mocked.promptAsyncMock.mockResolvedValueOnce({ data: undefined, error: null });
    mocked.messagesMock.mockResolvedValueOnce({
      data: [createAssistantMessage("All good", { completed: true })],
      error: null,
    });
    mocked.deleteMock.mockRejectedValueOnce(new Error("cleanup failed"));

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "All good",
      errorMessage: null,
    });
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("Failed to delete temporary session"),
      expect.any(Error),
    );
  });
});
