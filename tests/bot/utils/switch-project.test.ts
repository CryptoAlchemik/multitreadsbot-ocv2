import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { switchToProject } from "../../../src/bot/utils/switch-project.js";

const mocked = vi.hoisted(() => ({
  setCurrentProjectMock: vi.fn(),
  clearSessionMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  summaryAggregatorClearMock: vi.fn(),
  summaryAggregatorClearSessionMock: vi.fn(),
  dropQueuedPromptRequestsForRouteMock: vi.fn(),
  clearAllInteractionStateMock: vi.fn(),
  pinnedMessageManagerClearMock: vi.fn().mockResolvedValue(undefined),
  pinnedMessageManagerRefreshContextLimitMock: vi.fn().mockResolvedValue(undefined),
  pinnedMessageManagerGetContextLimitMock: vi.fn().mockReturnValue(0),
  keyboardManagerInitializeMock: vi.fn(),
  keyboardManagerClearContextMock: vi.fn(),
  keyboardManagerUpdateContextMock: vi.fn(),
  keyboardManagerUpdateAgentMock: vi.fn(),
  getStoredAgentMock: vi.fn().mockResolvedValue(undefined),
  resolveProjectAgentMock: vi.fn().mockResolvedValue(undefined),
  getStoredModelMock: vi.fn().mockReturnValue({ id: "model-1", provider: "cliproxy", variant: "default" }),
  createMainKeyboardMock: vi.fn().mockReturnValue({ keyboard: [] }),
  getMainKeyboardOptionsForScopeMock: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../../src/settings/manager.js", () => ({
  setCurrentProject: mocked.setCurrentProjectMock,
}));

vi.mock("../../../src/session/manager.js", () => ({
  clearSession: mocked.clearSessionMock,
  getCurrentSession: mocked.getCurrentSessionMock,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    clear: mocked.summaryAggregatorClearMock,
    clearSession: mocked.summaryAggregatorClearSessionMock,
  },
}));

vi.mock("../../../src/bot/handlers/prompt.js", () => ({
  dropQueuedPromptRequestsForRoute: mocked.dropQueuedPromptRequestsForRouteMock,
}));

vi.mock("../../../src/interaction/cleanup.js", () => ({
  clearAllInteractionState: mocked.clearAllInteractionStateMock,
}));

vi.mock("../../../src/pinned/manager.js", () => ({
  pinnedMessageManager: {
    clear: mocked.pinnedMessageManagerClearMock,
    refreshContextLimit: mocked.pinnedMessageManagerRefreshContextLimitMock,
    getContextLimit: mocked.pinnedMessageManagerGetContextLimitMock,
  },
}));

vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: mocked.keyboardManagerInitializeMock,
    clearContext: mocked.keyboardManagerClearContextMock,
    updateContext: mocked.keyboardManagerUpdateContextMock,
    updateAgent: mocked.keyboardManagerUpdateAgentMock,
  },
}));

vi.mock("../../../src/agent/manager.js", () => ({
  getStoredAgent: mocked.getStoredAgentMock,
  resolveProjectAgent: mocked.resolveProjectAgentMock,
}));

vi.mock("../../../src/model/manager.js", () => ({
  getStoredModel: mocked.getStoredModelMock,
}));

vi.mock("../../../src/variant/manager.js", () => ({
  formatVariantForButton: vi.fn(),
}));

vi.mock("../../../src/bot/utils/keyboard.js", () => ({
  createMainKeyboard: mocked.createMainKeyboardMock,
  getMainKeyboardOptionsForScope: mocked.getMainKeyboardOptionsForScopeMock,
}));

describe("switchToProject", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.getStoredModelMock.mockReturnValue({ id: "model-1", provider: "cliproxy", variant: "default" });
  });

  it("clears only the previous session route for the scope and does NOT call global summaryAggregator.clear()", async () => {
    const scopeKey = "123:456";
    mocked.getCurrentSessionMock.mockReturnValueOnce({
      id: "session-abc",
      serverId: "srv-1",
      directory: "/var/opt/old-project",
    });

    const ctx = {
      chat: { id: 123, type: "supergroup" },
      message: { message_thread_id: 456 },
      api: {},
    } as unknown as Context;

    const project = {
      id: "proj-2",
      worktree: "/var/opt/new-project",
      name: "new-project",
    };

    await switchToProject(ctx, project, "test_switch");

    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(project, scopeKey);
    expect(mocked.dropQueuedPromptRequestsForRouteMock).toHaveBeenCalledWith({
      serverId: "srv-1",
      sessionId: "session-abc",
    });
    expect(mocked.summaryAggregatorClearSessionMock).toHaveBeenCalledWith({
      serverId: "srv-1",
      sessionId: "session-abc",
    });
    expect(mocked.clearSessionMock).toHaveBeenCalledWith(scopeKey);
    expect(mocked.clearAllInteractionStateMock).toHaveBeenCalledWith("test_switch", scopeKey);
    expect(mocked.summaryAggregatorClearMock).not.toHaveBeenCalled();
  });

  it("handles case where no previous session existed in scope", async () => {
    const scopeKey = "123:456";
    mocked.getCurrentSessionMock.mockReturnValueOnce(undefined);

    const ctx = {
      chat: { id: 123, type: "supergroup" },
      message: { message_thread_id: 456 },
      api: {},
    } as unknown as Context;

    const project = {
      id: "proj-2",
      worktree: "/var/opt/new-project",
      name: "new-project",
    };

    await switchToProject(ctx, project, "test_switch");

    expect(mocked.setCurrentProjectMock).toHaveBeenCalledWith(project, scopeKey);
    expect(mocked.dropQueuedPromptRequestsForRouteMock).not.toHaveBeenCalled();
    expect(mocked.summaryAggregatorClearSessionMock).not.toHaveBeenCalled();
    expect(mocked.clearSessionMock).toHaveBeenCalledWith(scopeKey);
    expect(mocked.summaryAggregatorClearMock).not.toHaveBeenCalled();
  });
});
