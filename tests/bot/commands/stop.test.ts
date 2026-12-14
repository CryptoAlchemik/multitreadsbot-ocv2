import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { abortCommand } from "../../../src/bot/commands/abort.js";
import { clearAllInteractionState } from "../../../src/interaction/cleanup.js";
import { questionManager } from "../../../src/question/manager.js";
import { permissionManager } from "../../../src/permission/manager.js";
import { renameManager } from "../../../src/rename/manager.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { taskCreationManager } from "../../../src/scheduled-task/creation-manager.js";
import type { Question } from "../../../src/question/types.js";
import type { PermissionRequest } from "../../../src/permission/types.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  currentSession: null as { id: string; title: string; directory: string } | null,
  interruptMock: vi.fn(),
  activeMock: vi.fn(),
  getClientForServerMock: vi.fn(),
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: vi.fn(() => mocked.currentSession),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {
    session: {
      interrupt: mocked.interruptMock,
      active: mocked.activeMock,
    },
  },
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
  formatServerLabel: (server: { name: string }) => `Routed to server: ${server.name}`,
}));

const TEST_QUESTION: Question = {
  header: "Q1",
  question: "Pick one",
  options: [
    { label: "Yes", description: "accept" },
    { label: "No", description: "decline" },
  ],
};

const TEST_PERMISSION: PermissionRequest = {
  id: "perm-1",
  sessionID: "session-1",
  permission: "bash",
  patterns: ["npm test"],
  metadata: {},
  always: [],
};

function activateInteractionState(): void {
  questionManager.startQuestions([TEST_QUESTION], "req-stop");
  permissionManager.startPermission(TEST_PERMISSION, 101);
  renameManager.startWaiting("session-1", "D:/repo", "Old title");
  interactionManager.start({
    kind: "rename",
    expectedInput: "text",
    metadata: { sessionId: "session-1" },
  });
}

describe("bot/commands/abort", () => {
  beforeEach(() => {
    clearAllInteractionState("test_setup");
    taskCreationManager.clearAll();
    mocked.currentSession = null;
    mocked.interruptMock.mockReset();
    mocked.activeMock.mockReset();
    mocked.getClientForServerMock.mockReset();
    mocked.getClientForServerMock.mockResolvedValue({
      server: { name: "Default OpenCode" },
      client: {
        session: {
          interrupt: mocked.interruptMock,
          active: mocked.activeMock,
        },
      },
    });
  });

  it("clears interaction state even when there is no active session", async () => {
    activateInteractionState();

    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      reply: replyMock,
    } as unknown as Context;

    await abortCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(t("stop.cancelled_interaction"));
    expect(questionManager.isActive()).toBe(false);
    expect(permissionManager.isActive()).toBe(false);
    expect(renameManager.isWaitingForName()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
    expect(mocked.interruptMock).not.toHaveBeenCalled();
  });

  it("replies that the agent was not started when there is no session and no interaction", async () => {
    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = { reply: replyMock } as unknown as Context;

    await abortCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(t("stop.no_active_session"));
    expect(mocked.interruptMock).not.toHaveBeenCalled();
  });

  it("cancels scheduled task setup even when there is no active session", async () => {
    taskCreationManager.start(
      "project-1",
      "/repo/app",
      "default",
      "global",
      "build",
      {
        providerID: "openai",
        modelID: "gpt-5",
        variant: "fast",
      },
      "global",
    );
    interactionManager.start({
      kind: "task",
      expectedInput: "text",
      metadata: { stage: "prompt" },
    });

    const replyMock = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      reply: replyMock,
    } as unknown as Context;

    await abortCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(t("stop.cancelled_interaction"));
    expect(taskCreationManager.isActive()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
    expect(mocked.interruptMock).not.toHaveBeenCalled();
  });

  it("clears interaction state and aborts active session", async () => {
    activateInteractionState();

    mocked.currentSession = {
      id: "session-1",
      title: "Session",
      directory: "D:/repo",
    };

    mocked.interruptMock.mockResolvedValue({ interrupted: true });
    mocked.activeMock.mockResolvedValue({});

    const replyMock = vi.fn().mockResolvedValue({ message_id: 88 });
    const editMessageTextMock = vi.fn().mockResolvedValue(undefined);

    const ctx = {
      chat: { id: 777 },
      reply: replyMock,
      api: {
        editMessageText: editMessageTextMock,
      },
    } as unknown as Context;

    await abortCommand(ctx as never);

    expect(replyMock).toHaveBeenCalledWith(expect.stringContaining("Default OpenCode"));
    expect(mocked.interruptMock).toHaveBeenCalledWith(
      { sessionID: "session-1" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(editMessageTextMock).toHaveBeenCalledWith(
      777,
      88,
      expect.stringContaining("Default OpenCode"),
    );

    expect(questionManager.isActive()).toBe(false);
    expect(permissionManager.isActive()).toBe(false);
    expect(renameManager.isWaitingForName()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("aborts a topic session through its stored server instead of General selection", async () => {
    mocked.currentSession = {
      id: "session-staging",
      title: "Topic session",
      directory: "/srv/app",
      serverId: "staging",
    };
    mocked.interruptMock.mockResolvedValue({ interrupted: true });
    mocked.activeMock.mockResolvedValue({});
    const ctx = {
      chat: { id: 777 },
      reply: vi.fn().mockResolvedValue({ message_id: 88 }),
      api: { editMessageText: vi.fn().mockResolvedValue(undefined) },
    } as unknown as Context;

    await abortCommand(ctx as never);

    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("staging");
    expect(mocked.interruptMock).toHaveBeenCalledWith(
      { sessionID: "session-staging" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});
