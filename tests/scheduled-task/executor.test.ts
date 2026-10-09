import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduledTask } from "../../src/scheduled-task/types.js";

const mocked = vi.hoisted(() => ({
  createMock: vi.fn(),
  getMock: vi.fn(),
  switchAgentMock: vi.fn(),
  switchModelMock: vi.fn(),
  promptMock: vi.fn(),
  messageListMock: vi.fn(),
  activeMock: vi.fn(),
  interruptMock: vi.fn(),
  removeMock: vi.fn(),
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
  opencodeClient: {},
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

function createSessionInfo(overrides: Record<string, unknown> = {}) {
  return {
    id: "session-1",
    title: "Scheduled task run",
    location: { directory: "/repo/app" },
    agent: "build",
    model: { id: "gpt-5", providerID: "openai" },
    ...overrides,
  };
}

function createAssistantMessage(
  text: string,
  options: {
    completed?: boolean;
    error?: { type: string; message: string };
    finish?: string;
    content?: Array<Record<string, unknown>>;
  } = {},
) {
  return {
    id: "assistant-1",
    type: "assistant" as const,
    time: options.completed
      ? { created: Date.now(), completed: Date.now() }
      : { created: Date.now() },
    agent: "build",
    model: { id: "gpt-5", providerID: "openai" },
    content: options.content ?? (text ? [{ type: "text", text }] : []),
    finish: options.finish,
    error: options.error,
  };
}

function messages(...items: Array<ReturnType<typeof createAssistantMessage>>) {
  return { data: items };
}

describe("scheduled-task/executor", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocked)) {
      mock.mockReset();
    }
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "server-alt",
      client: {
        session: {
          create: mocked.createMock,
          get: mocked.getMock,
          switchAgent: mocked.switchAgentMock,
          switchModel: mocked.switchModelMock,
          prompt: mocked.promptMock,
          active: mocked.activeMock,
          interrupt: mocked.interruptMock,
          remove: mocked.removeMock,
          form: { list: mocked.formListMock, cancel: mocked.formCancelMock },
        },
        message: { list: mocked.messageListMock },
        permission: {
          request: { list: mocked.permissionListMock },
          reply: mocked.permissionReplyMock,
        },
      },
    });
    mocked.createMock.mockResolvedValue(createSessionInfo());
    mocked.getMock.mockResolvedValue(createSessionInfo());
    mocked.switchAgentMock.mockResolvedValue(undefined);
    mocked.switchModelMock.mockResolvedValue(undefined);
    mocked.promptMock.mockResolvedValue(undefined);
    mocked.activeMock.mockResolvedValue({});
    mocked.formListMock.mockResolvedValue([]);
    mocked.formCancelMock.mockResolvedValue(undefined);
    mocked.permissionListMock.mockResolvedValue({ data: [] });
    mocked.permissionReplyMock.mockResolvedValue(undefined);
    mocked.interruptMock.mockResolvedValue(undefined);
    mocked.removeMock.mockResolvedValue(undefined);
    mocked.cleanupIgnoresMock.mockResolvedValue(0);
    mocked.registerIgnoreMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a session, prompts, and polls until the assistant reply completes", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock
      .mockResolvedValueOnce(messages())
      .mockResolvedValueOnce(
        messages(createAssistantMessage("Finished successfully", { completed: true })),
      );
    mocked.activeMock.mockResolvedValueOnce({ "session-1": { type: "running" } });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());
    await vi.advanceTimersByTimeAsync(2000);

    await expect(resultPromise).resolves.toMatchObject({
      taskId: "task-1",
      status: "success",
      resultText: "Finished successfully",
      errorMessage: null,
    });
    expect(mocked.createMock).toHaveBeenCalledWith({
      location: { directory: "/repo/app" },
      title: "Scheduled task run",
    });
    expect(mocked.promptMock).toHaveBeenCalledWith({ sessionID: "session-1", text: "Send report" });
    expect(mocked.messageListMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      limit: 1,
      order: "desc",
      type: "assistant",
    });
    expect(mocked.activeMock).toHaveBeenCalledTimes(1);
    expect(mocked.messageListMock).toHaveBeenCalledTimes(2);
    expect(mocked.cleanupIgnoresMock).toHaveBeenCalledTimes(1);
    expect(mocked.registerIgnoreMock).toHaveBeenCalledWith("session-1");
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("server-alt");
  });

  it("does not switch agent or model when the session already matches the task", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValueOnce(
      messages(createAssistantMessage("Done", { completed: true })),
    );

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({ status: "success" });
    expect(mocked.getMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.switchAgentMock).not.toHaveBeenCalled();
    expect(mocked.switchModelMock).not.toHaveBeenCalled();
  });

  it("switches agent and model before prompting when the session differs from the task", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.getMock.mockResolvedValueOnce(
      createSessionInfo({ agent: "plan", model: { id: "other", providerID: "anthropic" } }),
    );
    mocked.messageListMock.mockResolvedValueOnce(
      messages(createAssistantMessage("Done", { completed: true })),
    );

    await expect(
      executeScheduledTask(
        createTask({
          agent: "review",
          model: { providerID: "openai", modelID: "gpt-5", variant: "high" },
        }),
      ),
    ).resolves.toMatchObject({ status: "success" });

    expect(mocked.switchAgentMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      agent: "review",
    });
    expect(mocked.switchModelMock).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { id: "gpt-5", providerID: "openai", variant: "high" },
    });
    expect(mocked.switchModelMock.mock.invocationCallOrder[0]).toBeLessThan(
      mocked.promptMock.mock.invocationCallOrder[0],
    );
  });

  it("re-reads messages after idle before returning the assistant result", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock
      .mockResolvedValueOnce(messages(createAssistantMessage("Partial output")))
      .mockResolvedValueOnce(
        messages(createAssistantMessage("Final completed output", { completed: true })),
      );
    mocked.activeMock.mockResolvedValueOnce({});

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Final completed output",
      errorMessage: null,
    });
    expect(mocked.messageListMock).toHaveBeenCalledTimes(2);
  });

  it("returns a helpful timeout message when prompt fails with timeout", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.promptMock.mockRejectedValueOnce(new Error("Request timed out after 300000ms"));

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: expect.stringContaining("https://opencode.ai/docs/config/#models"),
    });
    expect(mocked.messageListMock).not.toHaveBeenCalled();
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("returns a helpful timeout message when assistant result contains a timeout error", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValueOnce(
      messages(
        createAssistantMessage("", {
          completed: true,
          error: { type: "provider", message: "Model request timed out" },
        }),
      ),
    );

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: expect.stringContaining("Check OpenCode model timeout settings"),
    });
  });

  it("fails when execution stays busy beyond the bot polling deadline", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValue(messages());
    mocked.activeMock.mockResolvedValue({ "session-1": { type: "running" } });

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-16T10:00:00.000Z"));

    const resultPromise = executeScheduledTask(createTask());
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000 + 2000);

    await expect(resultPromise).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: "Scheduled task exceeded bot execution timeout after 120 minutes.",
    });
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("treats an empty completed assistant reply as an execution error", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValue(
      messages(
        createAssistantMessage("", {
          completed: true,
          finish: "stop",
          content: [{ type: "reasoning", text: "thinking" }],
        }),
      ),
    );

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(1500);

    await expect(resultPromise).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage: "Scheduled task returned an empty assistant response",
    });
    expect(mocked.messageListMock).toHaveBeenCalledTimes(4);
    expect(mocked.removeMock).not.toHaveBeenCalled();
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Empty completed assistant response diagnostics",
      expect.objectContaining({
        taskId: "task-1",
        sessionId: "session-1",
        directory: "/repo/app",
        readCount: 4,
        assistantMessage: expect.objectContaining({
          id: "assistant-1",
          completed: true,
          summary: false,
          finish: "stop",
          parts: [expect.objectContaining({ type: "reasoning", textLength: 8 })],
        }),
      }),
    );
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("Keeping temporary session for inspection"),
    );
  });

  it("re-reads an empty completed assistant reply before accepting late text", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    const empty = messages(createAssistantMessage("", { completed: true }));
    mocked.messageListMock
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(
        messages(createAssistantMessage("Late completed output", { completed: true })),
      );

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(1500);

    await expect(resultPromise).resolves.toMatchObject({
      status: "success",
      resultText: "Late completed output",
      errorMessage: null,
    });
    expect(mocked.messageListMock).toHaveBeenCalledTimes(4);
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("waits for the final assistant response after completed tool-call turns", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    const toolCallTurn = messages(
      createAssistantMessage("", {
        completed: true,
        finish: "tool-calls",
        content: [
          { type: "text", text: "Let me check" },
          { type: "tool", id: "tool-1", name: "bash", state: { status: "completed" } },
        ],
      }),
    );

    mocked.messageListMock
      .mockResolvedValueOnce(toolCallTurn)
      .mockResolvedValueOnce(toolCallTurn)
      .mockResolvedValueOnce(toolCallTurn)
      .mockResolvedValueOnce(toolCallTurn)
      .mockResolvedValueOnce(
        messages(
          createAssistantMessage("SCHEDULED_TASK_FINAL_OK", { completed: true, finish: "stop" }),
        ),
      );
    mocked.activeMock.mockResolvedValue({ "session-1": { type: "running" } });

    vi.useFakeTimers();

    const resultPromise = executeScheduledTask(createTask());

    await vi.advanceTimersByTimeAsync(8000);

    await expect(resultPromise).resolves.toMatchObject({
      status: "success",
      resultText: "SCHEDULED_TASK_FINAL_OK",
      errorMessage: null,
    });
    expect(mocked.messageListMock).toHaveBeenCalledTimes(5);
    expect(mocked.activeMock).toHaveBeenCalledTimes(4);
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.loggerWarnMock).not.toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Empty completed assistant response diagnostics",
      expect.anything(),
    );
  });

  it("uses only text content for the result, ignoring reasoning and tool content", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValueOnce(
      messages(
        createAssistantMessage("", {
          completed: true,
          content: [
            { type: "reasoning", text: "internal thoughts" },
            { type: "text", text: "Real " },
            { type: "tool", id: "tool-1", name: "bash", state: { status: "completed" } },
            { type: "text", text: "scheduled result" },
          ],
        }),
      ),
    );

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Real scheduled result",
      errorMessage: null,
    });
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("fails, cancels, aborts, and cleans up when scheduled task requests a form", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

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
    expect(mocked.interruptMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.messageListMock).not.toHaveBeenCalled();
  });

  it("fails, rejects, aborts, and cleans up when scheduled task asks permission", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.permissionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "permission-1",
          sessionID: "session-1",
          action: "edit",
          resources: ["src/index.ts"],
          metadata: {},
          save: [],
        },
      ],
    });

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
    expect(mocked.interruptMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.messageListMock).not.toHaveBeenCalled();
  });

  it("still aborts and cleans up when rejecting an interactive permission fails", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.permissionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "permission-1",
          sessionID: "session-1",
          action: "edit",
          resources: ["src/index.ts"],
          metadata: {},
          save: [],
        },
      ],
    });
    mocked.permissionReplyMock.mockRejectedValueOnce(new Error("reply failed"));

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "error",
      resultText: null,
      errorMessage:
        "Scheduled task requested interactive permission and cannot continue unattended.",
    });
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      expect.stringContaining("requestId=permission-1"),
      expect.objectContaining({ message: "reply failed" }),
    );
    expect(mocked.interruptMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
    expect(mocked.messageListMock).not.toHaveBeenCalled();
  });

  it("continues polling when listing pending permissions fails", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.permissionListMock.mockRejectedValueOnce(new Error("V2 permissions rejected"));
    mocked.messageListMock.mockResolvedValueOnce(
      messages(createAssistantMessage("Done", { completed: true })),
    );

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Done",
      errorMessage: null,
    });
    expect(mocked.loggerWarnMock).toHaveBeenCalledWith(
      "[ScheduledTaskExecutor] Failed to list pending permissions: sessionId=session-1",
      expect.any(Error),
    );
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("ignores pending interactive requests for other sessions", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.formListMock.mockResolvedValueOnce([
      {
        id: "form-1",
        sessionID: "other-session",
        fields: [],
      },
    ]);
    mocked.permissionListMock.mockResolvedValueOnce({
      data: [
        {
          id: "permission-1",
          sessionID: "other-session",
          action: "edit",
          resources: ["src/index.ts"],
          metadata: {},
          save: [],
        },
      ],
    });
    mocked.messageListMock.mockResolvedValueOnce(
      messages(createAssistantMessage("Done", { completed: true })),
    );

    await expect(executeScheduledTask(createTask())).resolves.toMatchObject({
      status: "success",
      resultText: "Done",
      errorMessage: null,
    });
    expect(mocked.formCancelMock).not.toHaveBeenCalled();
    expect(mocked.permissionReplyMock).not.toHaveBeenCalled();
    expect(mocked.interruptMock).not.toHaveBeenCalled();
    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "session-1" });
  });

  it("keeps the successful result even if temporary session cleanup fails", async () => {
    const { executeScheduledTask } = await import("../../src/scheduled-task/executor.js");

    mocked.messageListMock.mockResolvedValueOnce(
      messages(createAssistantMessage("All good", { completed: true })),
    );
    mocked.removeMock.mockRejectedValueOnce(new Error("cleanup failed"));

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
