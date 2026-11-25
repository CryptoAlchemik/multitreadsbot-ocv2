import { describe, it, expect, vi, beforeEach } from "vitest";

const execFileMock = vi.hoisted(() => vi.fn());
const readFileMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: execFileMock,
}));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readFile: readFileMock,
}));

import { DevopsCliClient } from "../../src/devops/client.js";

type ExecCallback = (error: Error | null, stdout: string, stderr: string) => void;

function mockCliOutput(stdout: string, error: Error | null = null): void {
  execFileMock.mockImplementation(
    (_cmd: string, _args: string[], _options: unknown, callback: ExecCallback) => {
      callback(error, stdout, "");
    },
  );
}

function lastArgs(): string[] {
  return execFileMock.mock.calls.at(-1)?.[1] as string[];
}

describe("DevopsCliClient", () => {
  let client: DevopsCliClient;

  beforeEach(() => {
    execFileMock.mockReset();
    readFileMock.mockReset();
    client = new DevopsCliClient();
  });

  it("uses the real CLI path and root by default", async () => {
    mockCliOutput("[DRY RUN] checked=10 targets=2 events=0\n");
    await client.watchdogCheck();

    const [cmd, , options] = execFileMock.mock.calls[0] as [string, string[], { cwd: string }];
    expect(cmd).toBe("/var/opt/opencode-devops/bin/opencode-devops");
    expect(options.cwd).toBe("/var/opt/opencode-devops");
  });

  it("runs watchdog-check live and reports healthy without events", async () => {
    mockCliOutput("[LIVE] checked=287 targets=27 events=0\n");

    const result = await client.watchdogCheck();

    expect(lastArgs()).toEqual(["watchdog-check"]);
    expect(result.healthy).toBe(true);
    expect(result.checked).toBe(287);
    expect(result.targets).toBe(27);
    expect(result.events).toEqual([]);
  });

  it("parses watchdog events", async () => {
    mockCliOutput(
      [
        "log: agentmemory-mcp pid=1472315 reasons=age",
        "restart_blocked: opencode-serve pid=1473452 reasons=cpu,rss",
        "[DRY RUN] checked=278 targets=27 events=2",
        "",
      ].join("\n"),
    );

    const result = await client.watchdogCheck();

    expect(result.healthy).toBe(false);
    expect(result.events).toEqual([
      { action: "log", kind: "agentmemory-mcp", pid: 1472315, reasons: ["age"] },
      { action: "restart_blocked", kind: "opencode-serve", pid: 1473452, reasons: ["cpu", "rss"] },
    ]);
  });

  it.each(["restart", "restart_failed", "restart_skipped"])(
    "parses %s with consecutive and the LIVE summary",
    async (action) => {
      mockCliOutput(
        `${action}: agentmemory-engine pid=123 reasons=rss consecutive=7\n[LIVE] checked=27 targets=3 events=1\n`,
      );

      const result = await client.watchdogCheck();

      expect(result.events[0]).toMatchObject({ action, kind: "agentmemory-engine", pid: 123, reasons: ["rss"], consecutive: 7 });
      expect(result).toMatchObject({ checked: 27, targets: 3 });
    },
  );

  it("parses legacy event lines without consecutive counts", async () => {
    mockCliOutput(
      "log: agentmemory-engine pid=12 reasons=orphan\n[LIVE] checked=1 targets=1 events=1\n",
    );

    const result = await client.watchdogCheck();

    expect(result.events[0]?.consecutive).toBeUndefined();
  });

  it("parses a LIVE summary with no findings", async () => {
    mockCliOutput("[LIVE] checked=287 targets=27 events=0\n");

    const result = await client.watchdogCheck();

    expect(result).toMatchObject({ checked: 287, targets: 27, healthy: true });
  });

  it("parses status output", async () => {
    mockCliOutput(
      [
        "OpenCode DevOps status",
        "projects: 9",
        "tasks: 4",
        "blocked: 1",
        "watchdog config: present",
        "systemd units: 2/4",
      ].join("\n"),
    );

    const result = await client.status();

    expect(lastArgs()).toEqual(["status"]);
    expect(result).toMatchObject({
      projects: 9,
      tasks: 4,
      blocked: 1,
      watchdogConfigPresent: true,
      systemdUnits: "2/4",
    });
  });

  it("handles missing status fields", async () => {
    mockCliOutput("OpenCode DevOps status\nwatchdog config: missing\n");

    const result = await client.status();

    expect(result.projects).toBe(0);
    expect(result.watchdogConfigPresent).toBe(false);
    expect(result.systemdUnits).toBeUndefined();
  });

  it("parses extract-tasks output", async () => {
    mockCliOutput("extracted 7 tasks to state/tasks.json\n");

    const result = await client.extractTasks();

    expect(lastArgs()).toEqual(["extract-tasks"]);
    expect(result.extractedTasks).toBe(7);
    expect(result.outputPath).toBe("state/tasks.json");
  });

  it("previews GitHub sync in dry-run mode only", async () => {
    mockCliOutput('{\n  "created": []\n}\n\n[DRY RUN] created=3 updated=1 skipped=5 errors=2\n');

    const result = await client.syncGithubPreview();

    expect(lastArgs()).toEqual(["sync-github", "--sync-projects", "--dry-run"]);
    expect(result).toMatchObject({ dryRun: true, created: 3, updated: 1, skipped: 5, errors: 2 });
  });

  it("passes the stack gh config dir to the CLI", async () => {
    mockCliOutput("OpenCode DevOps status\n");
    await client.status();

    const [, , options] = execFileMock.mock.calls[0] as [
      string,
      string[],
      { env: NodeJS.ProcessEnv },
    ];
    expect(options.env.GH_CONFIG_DIR).toBe(process.env.GH_CONFIG_DIR ?? "/root/.config/gh");
  });

  it("parses extended status output", async () => {
    mockCliOutput(
      [
        "OpenCode DevOps status",
        "projects: 21",
        "tasks: 32",
        "blocked: 0",
        "watchdog config: present",
        "systemd units: 4/4",
        "active tasks: 5",
        "tracked issues: 3",
        "last sync: 2026-10-12T11:43:17Z",
        "boards: https://github.com/users/alice/projects",
      ].join("\n"),
    );

    const result = await client.status();

    expect(result).toMatchObject({
      projects: 21,
      activeTasks: 5,
      trackedIssues: 3,
      lastSync: "2026-10-12T11:43:17Z",
      boardsUrl: "https://github.com/users/alice/projects",
    });
  });

  it("parses discover output", async () => {
    mockCliOutput(
      "wrote 21 projects to config/projects.json\nwith github repo: 19 without: 2\nnext: x\n",
    );

    const result = await client.discover();

    expect(lastArgs()).toEqual(["discover"]);
    expect(result).toMatchObject({ projects: 21, withRepo: 19, withoutRepo: 2 });
  });

  it("parses extract-tasks status breakdown", async () => {
    mockCliOutput(
      "extracted 32 tasks to state/tasks.json\nby status: done=27 in_progress=4 todo=1\nwithout github repo: 13\n",
    );

    const result = await client.extractTasks();

    expect(result.byStatus).toEqual({ done: 27, in_progress: 4, todo: 1 });
    expect(result.withoutRepo).toBe(13);
  });

  it("runs a live sync and parses changes, disabled repos and board stats", async () => {
    mockCliOutput(
      [
        "created: alice/app https://github.com/alice/app/issues/1",
        "updated: alice/app https://github.com/alice/app/issues/2 status=done",
        "issues disabled: alice/infra (enable Issues in repo settings to sync its tasks)",
        "boards: found=1 created=1 items=2 errors=0",
        "[LIVE] created=1 updated=1 skipped=4 errors=0 unchanged=3",
      ].join("\n"),
    );

    const result = await client.syncGithubLive();

    expect(lastArgs()).toEqual(["sync-github", "--sync-projects"]);
    expect(result).toMatchObject({
      dryRun: false,
      created: 1,
      updated: 1,
      unchanged: 3,
      issuesDisabled: ["alice/infra"],
      boards: "found=1 created=1 items=2 errors=0",
    });
    expect(result.changes).toHaveLength(2);
  });

  it("returns the live sync summary when the CLI exits with per-task errors", async () => {
    mockCliOutput(
      "error: alice/app abc boom\n[LIVE] created=0 updated=0 skipped=0 errors=1 unchanged=0\n",
      new Error("Command failed"),
    );

    const result = await client.syncGithubLive();

    expect(result.errors).toBe(1);
    expect(result.errorLines).toEqual(["alice/app abc boom"]);
  });

  it("generates a report and returns the written file content", async () => {
    mockCliOutput("wrote report to state/report-latest.md\n");
    readFileMock.mockResolvedValue("# OpenCode DevOps Report\n");

    const report = await client.generateReport();

    expect(lastArgs()).toEqual(["report", "--since", "24h"]);
    expect(readFileMock).toHaveBeenCalledWith(
      "/var/opt/opencode-devops/state/report-latest.md",
      "utf8",
    );
    expect(report).toBe("# OpenCode DevOps Report\n");
  });

  it("isAvailable is false when the CLI cannot run", async () => {
    mockCliOutput("", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));

    expect(await client.isAvailable()).toBe(false);
  });

  it("rejects when the CLI fails", async () => {
    mockCliOutput("", new Error("boom"));

    await expect(client.watchdogCheck()).rejects.toThrow("boom");
  });

  it("runs dynamic-model check and parses JSON result", async () => {
    mockCliOutput(
      JSON.stringify({
        healthy: true,
        status: "active",
        errors: [],
        new_models: ["gemini-4-carbon-high"],
        total_models: 88,
      }),
    );

    const result = await client.dynamicModelCheck();

    expect(lastArgs()).toEqual(["dynamic-model", "check", "--json"]);
    expect(result.healthy).toBe(true);
    expect(result.status).toBe("active");
    expect(result.newModels).toEqual(["gemini-4-carbon-high"]);
    expect(result.totalModels).toBe(88);
  });

  it("parses unhealthy dynamic-model output with errors", async () => {
    mockCliOutput(
      JSON.stringify({
        healthy: false,
        status: "failed",
        errors: [{ source: "plugin", level: "error", message: "plugin crashed" }],
        new_models: [],
        total_models: 30,
      }),
    );

    const result = await client.dynamicModelCheck();

    expect(result.healthy).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.errors).toEqual([
      { source: "plugin", level: "error", message: "plugin crashed" },
    ]);
  });
});
