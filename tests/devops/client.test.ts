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

  it("runs watchdog-check in dry-run mode and reports healthy without events", async () => {
    mockCliOutput("[DRY RUN] checked=287 targets=27 events=0\n");

    const result = await client.watchdogCheck();

    expect(lastArgs()).toEqual(["watchdog-check", "--dry-run"]);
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

    expect(lastArgs()).toEqual(["sync-github", "--dry-run"]);
    expect(result).toMatchObject({ dryRun: true, created: 3, updated: 1, skipped: 5, errors: 2 });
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
});
