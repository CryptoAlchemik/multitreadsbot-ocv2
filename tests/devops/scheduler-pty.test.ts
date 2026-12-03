import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const home = vi.hoisted(() => ({ dir: "" }));
const bindings = vi.hoisted(() => ({
  value: undefined as undefined | Record<string, unknown>,
}));

vi.mock("../../src/runtime/paths.js", () => ({
  getRuntimePaths: () => ({ appHome: home.dir }),
}));
vi.mock("../../src/settings/manager.js", () => ({
  getDevopsSettings: () => ({ chatId: -100, threadId: 5 }),
  findTopicSessionBindingBySessionId: () => bindings.value,
}));

const { DevopsScheduler } = await import("../../src/devops/scheduler.js");
const { TRIAGE_ACTOR_ENV } = await import("../../src/devops/triage-actions.js");

const candidate = { sessionId: "ses_abc123", ptyId: "pty_aaaa1111", pid: 4242 };

function activeBinding(): Record<string, unknown> {
  return { status: "active", serverId: "srv", chatId: -100, threadId: 5, scopeKey: "scope" };
}

describe("DevopsScheduler PTY alerts", () => {
  let dir: string;
  let client: { watchdogCheck: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn>; triagePtyCandidates?: ReturnType<typeof vi.fn> };
  let topic: { updatePinnedDashboard: ReturnType<typeof vi.fn>; sendAlert: ReturnType<typeof vi.fn> };
  let scheduler: InstanceType<typeof DevopsScheduler>;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sched-pty-"));
    home.dir = dir;
    process.env[TRIAGE_ACTOR_ENV] = "7";
    bindings.value = activeBinding();
    client = {
      watchdogCheck: vi.fn().mockResolvedValue({ healthy: true, events: [] }),
      status: vi.fn().mockResolvedValue({ projects: 1, watchdogConfigPresent: true }),
      triagePtyCandidates: vi.fn().mockResolvedValue([candidate]),
    };
    topic = {
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
      sendAlert: vi.fn(async (_html: string, _kb: unknown, before?: (m: { messageId: number; threadId: number }) => Promise<void>) => {
        await before?.({ messageId: 42, threadId: 5 });
        return { messageId: 42, threadId: 5 };
      }),
    };
    scheduler = new DevopsScheduler(client as never, topic as never, { checkIntervalMinutes: 10 }, {
      tick: async () => {},
    });
  });

  afterEach(() => {
    scheduler.stop();
    delete process.env[TRIAGE_ACTOR_ENV];
    rmSync(dir, { recursive: true, force: true });
  });

  it("Given a candidate with an active scoped binding, When checked, Then one alert with a PTY keyboard is sent and bound", async () => {
    await scheduler.triggerCheckNow();

    const calls = topic.sendAlert.mock.calls.filter((call) => call[1] !== undefined);
    expect(calls).toHaveLength(1);
    const pending = scheduler.triageStore.listPending();
    expect(pending.map((action) => [action.sessionId, action.title, action.analysis, action.messageId]))
      .toEqual([["ses_abc123", "PTY awaiting", "pty_aaaa1111", 42]]);
  });

  it("Given the same candidate on the next check, When checked again, Then no duplicate alert is sent", async () => {
    await scheduler.triggerCheckNow();
    await scheduler.triggerCheckNow();

    expect(topic.sendAlert.mock.calls.filter((call) => call[1] !== undefined)).toHaveLength(1);
  });

  it("Given no binding for the session, When checked, Then no alert is sent", async () => {
    bindings.value = undefined;

    await scheduler.triggerCheckNow();

    expect(topic.sendAlert).not.toHaveBeenCalled();
    expect(scheduler.triageStore.listPending()).toEqual([]);
  });

  it("Given a binding in another topic, When checked, Then no alert is sent", async () => {
    bindings.value = { ...activeBinding(), threadId: 9 };

    await scheduler.triggerCheckNow();

    expect(topic.sendAlert).not.toHaveBeenCalled();
  });

  it("Given no configured actor, When checked, Then no alert is sent", async () => {
    delete process.env[TRIAGE_ACTOR_ENV];

    await scheduler.triggerCheckNow();

    expect(topic.sendAlert).not.toHaveBeenCalled();
  });

  it("Given a client without PTY support, When checked, Then the check still succeeds", async () => {
    delete client.triagePtyCandidates;

    const result = await scheduler.triggerCheckNow();

    expect(result?.healthy).toBe(true);
    expect(topic.sendAlert).not.toHaveBeenCalled();
  });

  it("Given the CLI throws, When checked, Then the check still succeeds with no alert", async () => {
    client.triagePtyCandidates?.mockRejectedValue(new Error("boom"));

    const result = await scheduler.triggerCheckNow();

    expect(result?.healthy).toBe(true);
    expect(topic.sendAlert).not.toHaveBeenCalled();
  });

  it("Given delivery fails, When checked, Then the action is failed and a retry is allowed", async () => {
    topic.sendAlert.mockRejectedValueOnce(new Error("telegram down"));

    await scheduler.triggerCheckNow();
    expect(scheduler.triageStore.listPending()).toEqual([]);
    await scheduler.triggerCheckNow();

    expect(topic.sendAlert.mock.calls.filter((call) => call[1] !== undefined)).toHaveLength(2);
  });
});
