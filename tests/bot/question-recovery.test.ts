import { beforeEach, describe, expect, it, vi } from "vitest";
import { questionManager } from "../../src/question/manager.js";
import { logger } from "../../src/utils/logger.js";

const mocked = vi.hoisted(() => ({
  formListMock: vi.fn(),
  getClientForServerMock: vi.fn(),
  wasClosedMock: vi.fn(),
  ignoredSessions: new Set<string>(),
  bindings: [] as Array<{
    serverId?: string;
    sessionId: string;
    scopeKey: string;
    status: string;
    projectWorktree?: string;
  }>,
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../src/topic/manager.js", () => ({
  listAllTopicBindings: () => mocked.bindings,
}));

vi.mock("../../src/scheduled-task/session-ignore.js", () => ({
  isScheduledTaskSessionIgnored: (sessionId: string) => mocked.ignoredSessions.has(sessionId),
}));

vi.mock("../../src/bot/handlers/question.js", () => ({
  wasQuestionClosed: mocked.wasClosedMock,
}));

const form = (id: string, sessionID: string) => ({ id, sessionID, title: "t", fields: [] });

async function loadRecovery() {
  const module = await import("../../src/bot/question-recovery.js");
  module.resetQuestionRecoveryState();
  return module;
}

describe("bot/question-recovery", () => {
  const handler = vi.fn();

  beforeEach(() => {
    vi.useRealTimers();
    questionManager.clear("-100:2");
    mocked.formListMock.mockReset();
    mocked.wasClosedMock.mockReset().mockReturnValue(false);
    mocked.ignoredSessions.clear();
    mocked.getClientForServerMock.mockReset().mockResolvedValue({
      client: { session: { form: { list: mocked.formListMock } } },
    });
    handler.mockReset().mockResolvedValue(undefined);
    mocked.bindings = [
      { serverId: "default", sessionId: "ses-bound", scopeKey: "-100:2", status: "active", projectWorktree: "/repo" },
    ];
  });


  it("shows a pending form of a bound session through the handler", async () => {
    mocked.formListMock.mockResolvedValue([form("form-1", "ses-bound")]);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(mocked.formListMock).toHaveBeenCalledWith({ sessionID: "ses-bound" }, { signal: expect.any(AbortSignal) });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({
      route: { serverId: "default", sessionId: "ses-bound" },
      directory: "/repo",
      form: expect.objectContaining({ id: "form-1" }),
    });
  });

  it("does not show a form twice once it is displayed", async () => {
    mocked.formListMock.mockResolvedValue([form("form-1", "ses-bound")]);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);
    handler.mockImplementation(({ form: shown }: { form: { id: string } }) => {
      questionManager.startQuestions([], shown.id, "-100:2");
    });

    await recoverPendingQuestions();
    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(handler).toHaveBeenCalledTimes(1);
    questionManager.clear("-100:2");
  });

  it("skips closed forms, ignored scheduled-task sessions, inactive bindings and busy scopes", async () => {
    mocked.formListMock.mockResolvedValue([form("form-closed", "ses-bound")]);
    mocked.wasClosedMock.mockReturnValue(true);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);
    await recoverPendingQuestions();

    mocked.wasClosedMock.mockReturnValue(false);
    questionManager.startQuestions([], "other-form", "-100:2");
    await recoverPendingQuestions();
    questionManager.clear("-100:2");

    mocked.ignoredSessions.add("ses-bound");
    await recoverPendingQuestions();
    mocked.ignoredSessions.clear();
    mocked.bindings[0].status = "abandoned";
    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(handler).not.toHaveBeenCalled();
  });

  it("ignores forms that belong to another session", async () => {
    mocked.formListMock.mockResolvedValue([form("form-x", "ses-other")]);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(handler).not.toHaveBeenCalled();
  });

  it("survives list failures and recovers on the next run", async () => {
    mocked.formListMock.mockRejectedValueOnce(new Error("down")).mockResolvedValue([form("form-1", "ses-bound")]);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await expect(recoverPendingQuestions()).resolves.toBeUndefined();
    expect(handler).not.toHaveBeenCalled();
    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("warns once and stops querying a session whose project directory is gone", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    mocked.formListMock.mockImplementation(async ({ sessionID }: { sessionID: string }) => {
      if (sessionID === "ses-bound") {
        throw Object.assign(new Error("Location not found: /repo"), {
          _tag: "LocationNotFoundError",
          location: { directory: "/repo" },
        });
      }
      return [form("form-2", sessionID)];
    });
    mocked.bindings.push({ serverId: "default", sessionId: "ses-other", scopeKey: "-100:3", status: "active", projectWorktree: "/other" });
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await recoverPendingQuestions();
    await recoverPendingQuestions();
    stopQuestionRecovery();

    const goneWarnings = warn.mock.calls.filter(([message]) => String(message).includes("no longer exists"));
    expect(goneWarnings).toHaveLength(1);
    expect(goneWarnings[0][1]).toEqual(expect.objectContaining({ sessionId: "ses-bound", directory: "/repo" }));
    expect(mocked.formListMock.mock.calls.filter(([input]) => input.sessionID === "ses-bound")).toHaveLength(1);
    expect(mocked.formListMock.mock.calls.filter(([input]) => input.sessionID === "ses-other")).toHaveLength(2);
    expect(handler).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("keeps ordinary list errors on the regular path", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    mocked.formListMock.mockRejectedValue(new Error("down"));
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await recoverPendingQuestions();
    await recoverPendingQuestions();
    stopQuestionRecovery();

    expect(mocked.formListMock).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("Failed to recover session forms"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("survives a client lookup failure and a list timeout", async () => {
    vi.useFakeTimers();
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    mocked.getClientForServerMock.mockRejectedValueOnce(new Error("no client"));
    await expect(recoverPendingQuestions()).resolves.toBeUndefined();

    mocked.formListMock.mockImplementation(() => new Promise(() => {}));
    const run = recoverPendingQuestions();
    await vi.advanceTimersByTimeAsync(5_001);
    await expect(run).resolves.toBeUndefined();
    stopQuestionRecovery();

    expect(handler).not.toHaveBeenCalled();
  });

  it("restricts a run to the requested server", async () => {
    mocked.bindings.push({ serverId: "remote", sessionId: "ses-remote", scopeKey: "-100:3", status: "active", projectWorktree: "/r" });
    mocked.formListMock.mockResolvedValue([]);
    const { recoverPendingQuestions, startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();
    startQuestionRecovery(() => null, handler);

    await recoverPendingQuestions({ serverId: "remote" });
    stopQuestionRecovery();

    expect(mocked.getClientForServerMock).toHaveBeenCalledTimes(1);
    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("remote");
  });

  it("starts an immediate run only when the api is available and stops its interval", async () => {
    mocked.formListMock.mockResolvedValue([]);
    const { startQuestionRecovery, stopQuestionRecovery } = await loadRecovery();

    startQuestionRecovery(() => null, handler);
    expect(mocked.getClientForServerMock).not.toHaveBeenCalled();
    startQuestionRecovery(() => ({}) as never, handler);
    await vi.waitFor(() => expect(mocked.getClientForServerMock).toHaveBeenCalledTimes(1));
    stopQuestionRecovery();
  });
});
