import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { ClientError } from "@opencode/client/promise";
import { permissionManager } from "../../src/permission/manager.js";
import type { PermissionRequest } from "../../src/permission/types.js";
import { logger } from "../../src/utils/logger.js";

const mocked = vi.hoisted(() => ({
  listMock: vi.fn(),
  sessionGetMock: vi.fn(),
  getClientForServerMock: vi.fn(),
  showMock: vi.fn(),
  dismissMock: vi.fn(),
  bindings: [] as Array<{
    serverId: string;
    sessionId: string;
    chatId: number;
    threadId: number;
    scopeKey: string;
    projectWorktree?: string;
  }>,
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../src/topic/manager.js", () => ({
  listAllTopicBindings: () => mocked.bindings,
  getTopicBindingBySessionId: (serverId: string, sessionId: string) =>
    mocked.bindings.find((b) => b.serverId === serverId && b.sessionId === sessionId),
  getSessionRouteTarget: (serverId: string, sessionId: string) => {
    const binding = mocked.bindings.find((b) => b.serverId === serverId && b.sessionId === sessionId);
    return binding
      ? { chatId: binding.chatId, threadId: binding.threadId, scopeKey: binding.scopeKey }
      : null;
  },
}));

vi.mock("../../src/bot/handlers/permission.js", () => ({
  showPermissionRequest: mocked.showMock,
  dismissPermissionRequest: mocked.dismissMock,
}));

const api = {} as Api;

function pending(id: string, sessionID: string) {
  return { id, sessionID, action: "bash", resources: ["npm test"] };
}

function localRequest(id: string, sessionID: string): PermissionRequest {
  return { id, sessionID, permission: "bash", patterns: ["npm test"], metadata: {}, always: [] };
}

function makeClient() {
  return {
    permission: { request: { list: mocked.listMock } },
    session: { get: mocked.sessionGetMock },
  };
}

function stalePrompt(id = "perm-stale", sessionID = "ses-bound", serverId = "default") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() - 60_000);
  permissionManager.startPermission(localRequest(id, sessionID), 12, "-100:2", {
    serverId,
    sessionId: sessionID,
  });
  vi.useRealTimers();
}

async function loadRecovery() {
  const module = await import("../../src/bot/permission-recovery.js");
  module.resetPermissionRecoveryState();
  return module;
}

describe("bot/permission-recovery", () => {
  beforeEach(() => {
    vi.useRealTimers();
    permissionManager.clear();
    permissionManager.clear("-100:2");
    mocked.listMock.mockReset();
    mocked.sessionGetMock.mockReset().mockResolvedValue({ location: { directory: "/repo" } });
    mocked.getClientForServerMock.mockReset();
    mocked.showMock.mockReset().mockResolvedValue(undefined);
    mocked.dismissMock.mockReset().mockResolvedValue(true);
    mocked.getClientForServerMock.mockResolvedValue({ client: makeClient() });
    mocked.bindings = [
      {
        serverId: "default",
        sessionId: "ses-bound",
        chatId: -100,
        threadId: 2,
        scopeKey: "-100:2",
        projectWorktree: "/repo",
      },
    ];
  });

  it("shows pending requests of bound sessions that are not displayed yet", async () => {
    mocked.listMock.mockResolvedValue({ data: [pending("perm-1", "ses-bound")] });
    const { recoverPendingPermissions } = await import("../../src/bot/permission-recovery.js");

    await recoverPendingPermissions(api);

    expect(mocked.showMock).toHaveBeenCalledTimes(1);
    expect(mocked.showMock).toHaveBeenCalledWith(
      api,
      -100,
      expect.objectContaining({ id: "perm-1", sessionID: "ses-bound", permission: "bash", patterns: ["npm test"] }),
      "-100:2",
      2,
      { serverId: "default", sessionId: "ses-bound" },
    );
  });

  it("shows a pending subagent request in the topic of its bound parent session", async () => {
    mocked.listMock.mockResolvedValue({ data: [pending("perm-child", "ses-child")] });
    mocked.sessionGetMock.mockImplementation(async ({ sessionID }: { sessionID: string }) =>
      sessionID === "ses-child"
        ? { parentID: "ses-bound", location: { directory: "/repo" } }
        : { location: { directory: "/repo" } },
    );
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);

    expect(mocked.showMock).toHaveBeenCalledWith(
      api,
      -100,
      expect.objectContaining({ id: "perm-child", sessionID: "ses-child" }),
      "-100:2",
      2,
      { serverId: "default", sessionId: "ses-child" },
    );
  });

  it("skips unbound sessions and requests that are already shown", async () => {
    permissionManager.startPermission(localRequest("perm-shown", "ses-bound"), 11, "-100:2", null);
    mocked.listMock.mockResolvedValue({
      data: [pending("perm-shown", "ses-bound"), pending("perm-other", "ses-unbound")],
    });
    const { recoverPendingPermissions } = await import("../../src/bot/permission-recovery.js");

    await recoverPendingPermissions(api);

    expect(mocked.showMock).not.toHaveBeenCalled();
    expect(mocked.dismissMock).not.toHaveBeenCalled();
  });

  it("drops a stale prompt only after two consecutive complete misses", async () => {
    stalePrompt();
    mocked.listMock.mockResolvedValue({ data: [] });
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    expect(mocked.dismissMock).not.toHaveBeenCalled();

    await recoverPendingPermissions(api);
    expect(mocked.dismissMock).toHaveBeenCalledWith(api, "perm-stale", {
      reason: "not_pending_on_server",
      remember: false,
    });
  });

  it("resets the miss counter when the request is seen again", async () => {
    stalePrompt();
    const { recoverPendingPermissions } = await loadRecovery();

    mocked.listMock.mockResolvedValue({ data: [] });
    await recoverPendingPermissions(api);
    mocked.listMock.mockResolvedValue({ data: [pending("perm-stale", "ses-bound")] });
    await recoverPendingPermissions(api);
    mocked.listMock.mockResolvedValue({ data: [] });
    await recoverPendingPermissions(api);

    expect(mocked.dismissMock).not.toHaveBeenCalled();
  });

  it("does not drop a prompt whose session directory was not queried", async () => {
    stalePrompt();
    mocked.sessionGetMock.mockRejectedValue(new Error("session lookup failed"));
    mocked.listMock.mockResolvedValue({ data: [] });
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);

    expect(mocked.dismissMock).not.toHaveBeenCalled();
  });

  it("queries the real session directory and shows a prompt found there", async () => {
    stalePrompt();
    mocked.sessionGetMock.mockResolvedValue({ location: { directory: "/sandbox/wt" } });
    mocked.listMock.mockImplementation(async (input?: { location?: { directory: string } }) => ({
      data: input?.location?.directory === "/sandbox/wt" ? [pending("perm-stale", "ses-bound")] : [],
    }));
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);

    expect(mocked.listMock).toHaveBeenCalledWith({ location: { directory: "/sandbox/wt" } }, expect.anything());
    expect(mocked.dismissMock).not.toHaveBeenCalled();
  });

  it("queries directories noted from permission events", async () => {
    mocked.listMock.mockResolvedValue({ data: [] });
    const { recoverPendingPermissions, notePermissionDirectory } = await loadRecovery();
    notePermissionDirectory("default", "/event/dir/");

    await recoverPendingPermissions(api);

    expect(mocked.listMock).toHaveBeenCalledWith({ location: { directory: "/event/dir" } }, expect.anything());
  });

  it("skips prompts of sessions without a topic binding (scheduled tasks)", async () => {
    stalePrompt("perm-task", "ses-task");
    mocked.listMock.mockResolvedValue({ data: [] });
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);

    expect(mocked.sessionGetMock).not.toHaveBeenCalled();
    expect(mocked.dismissMock).not.toHaveBeenCalled();
  });

  it("warns once and stops listing a directory that no longer exists", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    mocked.listMock.mockRejectedValue(
      new ClientError("UnexpectedStatus", { cause: { status: 404 }, detail: "404" }),
    );
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);

    const goneWarnings = warn.mock.calls.filter(([message]) => String(message).includes("no longer exists"));
    expect(goneWarnings).toHaveLength(1);
    expect(goneWarnings[0][1]).toEqual(expect.objectContaining({ directory: "/repo", serverId: "default" }));
    expect(mocked.listMock.mock.calls.filter(([input]) => input?.location?.directory === "/repo")).toHaveLength(1);
    expect(mocked.showMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps other directories listed when one directory is gone", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    mocked.bindings.push({
      serverId: "default",
      sessionId: "ses-other",
      chatId: -100,
      threadId: 3,
      scopeKey: "-100:3",
      projectWorktree: "/other",
    });
    mocked.listMock.mockImplementation(async (input?: { location?: { directory: string } }) => {
      if (input?.location?.directory === "/repo") {
        throw new ClientError("UnexpectedStatus", { cause: { status: 404 }, detail: "404" });
      }
      return { data: [pending("perm-other", "ses-other")] };
    });
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);

    expect(mocked.showMock).toHaveBeenCalledWith(
      api,
      -100,
      expect.objectContaining({ id: "perm-other" }),
      "-100:3",
      3,
      expect.anything(),
    );
    warn.mockRestore();
  });

  it("keeps ordinary list errors on the regular path", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    mocked.listMock.mockRejectedValue(new ClientError("UnexpectedStatus", { cause: { status: 500 }, detail: "500" }));
    const { recoverPendingPermissions } = await loadRecovery();

    await recoverPendingPermissions(api);
    await recoverPendingPermissions(api);

    expect(mocked.listMock.mock.calls.filter(([input]) => input?.location?.directory === "/repo")).toHaveLength(2);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("Failed to list pending permissions"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("times out a hung server without stalling the others", async () => {
    vi.useFakeTimers();
    mocked.bindings.push({
      serverId: "hung",
      sessionId: "ses-hung",
      chatId: -100,
      threadId: 3,
      scopeKey: "-100:3",
      projectWorktree: "/hung",
    });
    const hungList = vi.fn().mockReturnValue(new Promise(() => {}));
    mocked.getClientForServerMock.mockImplementation(async (serverId: string) => ({
      client:
        serverId === "hung"
          ? { permission: { request: { list: hungList } }, session: { get: vi.fn() } }
          : makeClient(),
    }));
    mocked.listMock.mockResolvedValue({ data: [pending("perm-1", "ses-bound")] });
    const { recoverPendingPermissions } = await loadRecovery();

    const done = recoverPendingPermissions(api);
    await vi.advanceTimersByTimeAsync(5_100);
    await done;

    expect(hungList).toHaveBeenCalled();
    expect(mocked.showMock).toHaveBeenCalledTimes(1);
  });

  it("runs once more after the current run when called while active", async () => {
    let release: (value: { data: never[] }) => void = () => {};
    mocked.listMock.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    mocked.listMock.mockResolvedValueOnce({ data: [] });
    mocked.listMock.mockResolvedValue({ data: [pending("perm-new", "ses-bound")] });
    const { recoverPendingPermissions } = await loadRecovery();

    const first = recoverPendingPermissions(api);
    await vi.waitFor(() => expect(mocked.listMock).toHaveBeenCalled());
    const second = recoverPendingPermissions(api, { serverId: "default" });
    expect(mocked.showMock).not.toHaveBeenCalled();

    release({ data: [] });
    await Promise.all([first, second]);

    expect(mocked.showMock).toHaveBeenCalledTimes(1);
  });

  it("replaces an activeRun older than the stuck-run guard", async () => {
    vi.useFakeTimers();
    mocked.getClientForServerMock.mockReturnValueOnce(new Promise(() => {}));
    mocked.listMock.mockResolvedValue({ data: [pending("perm-1", "ses-bound")] });
    const { recoverPendingPermissions } = await loadRecovery();

    void recoverPendingPermissions(api);
    await vi.advanceTimersByTimeAsync(61_000);
    await recoverPendingPermissions(api);

    expect(mocked.showMock).toHaveBeenCalledTimes(1);
  });

  it("keeps freshly shown prompts and prompts when the server list is unavailable", async () => {
    permissionManager.startPermission(localRequest("perm-fresh", "ses-bound"), 13, "-100:2", {
      serverId: "default",
      sessionId: "ses-bound",
    });
    mocked.listMock.mockResolvedValueOnce({ data: [] });
    const { recoverPendingPermissions } = await import("../../src/bot/permission-recovery.js");

    await recoverPendingPermissions(api);
    expect(mocked.dismissMock).not.toHaveBeenCalled();

    mocked.listMock.mockRejectedValue(new Error("server down"));
    await expect(recoverPendingPermissions(api)).resolves.toBeUndefined();
    expect(mocked.dismissMock).not.toHaveBeenCalled();
    expect(mocked.showMock).not.toHaveBeenCalled();
  });

  it("never throws when showing a request fails", async () => {
    mocked.showMock.mockRejectedValue(new Error("telegram down"));
    mocked.listMock.mockResolvedValue({ data: [pending("perm-1", "ses-bound")] });
    const { recoverPendingPermissions } = await import("../../src/bot/permission-recovery.js");

    await expect(recoverPendingPermissions(api)).resolves.toBeUndefined();
  });

  it("starts a periodic unref'd recovery and stops it", async () => {
    vi.useFakeTimers();
    mocked.listMock.mockResolvedValue({ data: [] });
    const { startPermissionRecovery, stopPermissionRecovery } = await import(
      "../../src/bot/permission-recovery.js"
    );

    startPermissionRecovery(() => api);
    await vi.advanceTimersByTimeAsync(0);
    const callsAtStart = mocked.listMock.mock.calls.length;
    expect(callsAtStart).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocked.listMock.mock.calls.length).toBeGreaterThan(callsAtStart);

    stopPermissionRecovery();
    const callsAfterStop = mocked.listMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocked.listMock.mock.calls.length).toBe(callsAfterStop);
  });
});
