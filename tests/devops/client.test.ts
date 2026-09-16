import { describe, it, expect, vi, beforeEach } from "vitest";
import { DevopsCliClient } from "../../src/devops/client.js";
import * as childProcess from "node:child_process";

vi.mock("node:child_process");

describe("DevopsCliClient", () => {
  let client: DevopsCliClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new DevopsCliClient({
      cliPath: "/var/opt/opencode-devops/bin/opencode-devops",
      cwd: "/var/opt/opencode-devops",
    });
  });

  it("parses healthy watchdog output", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, "[watchdog] ALL HEALTHY: 0 hung processes detected\n", "");
      return {} as any;
    });

    const result = await client.runWatchdogCheck();
    expect(result.healthy).toBe(true);
    expect(result.hungProcesses).toHaveLength(0);
  });

  it("detects hung process in watchdog output", async () => {
    const sampleOutput = `
[watchdog] WARNING: 1 hung processes detected
PID 41234: codegraph (RSS: 1200MB, CPU: 99.8%) - hung over 300s
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, sampleOutput, "");
      return {} as any;
    });

    const result = await client.runWatchdogCheck();
    expect(result.healthy).toBe(false);
    expect(result.hungProcesses.length).toBeGreaterThan(0);
    expect(result.hungProcesses[0].comm).toBe("codegraph");
  });

  it("isAvailable returns true when cli exits zero", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, "opencode-devops v1.0.0", "");
      return {} as any;
    });

    expect(await client.isAvailable()).toBe(true);
  });

  it("isAvailable returns false when cli is not found", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      const err = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      callback(err, "", "");
      return {} as any;
    });

    expect(await client.isAvailable()).toBe(false);
  });

  it("status returns parsed status result", async () => {
    const statusOutput = `
[status] Tracked repositories: 3
[status] Watchdog: active
[status] Last report: 2026-09-16T10:00:00Z
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, statusOutput, "");
      return {} as any;
    });

    const result = await client.status();
    expect(result.trackedRepositoriesCount).toBe(3);
    expect(result.watchdogActive).toBe(true);
    expect(result.rawOutput).toBe(statusOutput);
  });

  it("status handles missing data gracefully", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, "No data available", "");
      return {} as any;
    });

    const result = await client.status();
    expect(result.trackedRepositoriesCount).toBe(0);
    expect(result.watchdogActive).toBe(false);
  });

  it("extractTasks returns task counts from output", async () => {
    const extractOutput = `
[extract] Total tasks found: 12
[extract] repo-alpha: 7 tasks
[extract] repo-beta: 5 tasks
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, extractOutput, "");
      return {} as any;
    });

    const result = await client.extractTasks();
    expect(result.totalTasksFound).toBe(12);
    expect(result.repositories["repo-alpha"]).toBe(7);
    expect(result.repositories["repo-beta"]).toBe(5);
    expect(result.rawOutput).toBe(extractOutput);
  });

  it("syncGithub returns synced count and errors", async () => {
    const syncOutput = `
[sync] Synced tasks: 8
[sync] Errors: 0
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, syncOutput, "");
      return {} as any;
    });

    const result = await client.syncGithub();
    expect(result.syncedTasksCount).toBe(8);
    expect(result.errors).toHaveLength(0);
    expect(result.rawOutput).toBe(syncOutput);
  });

  it("syncGithub captures error lines", async () => {
    const syncOutput = `
[sync] Synced tasks: 2
[sync] ERROR: failed to push repo-gamma
[sync] Errors: 1
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, syncOutput, "");
      return {} as any;
    });

    const result = await client.syncGithub();
    expect(result.syncedTasksCount).toBe(2);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("getReport returns raw report output", async () => {
    const reportOutput = "# DevOps Report\nAll systems nominal.";
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, reportOutput, "");
      return {} as any;
    });

    const result = await client.getReport();
    expect(result).toContain("DevOps Report");
  });

  it("runWatchdogCheck rejects on command failure", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(new Error("Command failed: permission denied"), "", "");
      return {} as any;
    });

    await expect(client.runWatchdogCheck()).rejects.toThrow("Command failed");
  });

  it("status rejects on command failure", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(new Error("Command failed: exit code 1"), "", "");
      return {} as any;
    });

    await expect(client.status()).rejects.toThrow("Command failed");
  });
});
