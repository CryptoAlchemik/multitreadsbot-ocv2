import { execFile } from "node:child_process";
import type {
  DevopsSettings,
  WatchdogCheckResult,
  WatchdogProcessInfo,
  DevopsStatusResult,
  TaskExtractResult,
  GithubSyncResult,
} from "./types.js";

type CliSettings = Pick<DevopsSettings, "cliPath" | "cwd">;

const DEFAULT_TIMEOUT = 30_000;
const LONG_TIMEOUT = 60_000;

function run(
  cliPath: string,
  args: string[],
  cwd: string | undefined,
  timeout: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cliPath,
      args,
      { cwd, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

// Parses: "PID 41234: codegraph (RSS: 1200MB, CPU: 99.8%) - hung over 300s"
const HUNG_PROCESS_RE =
  /PID\s+(\d+):\s+(\S+)\s+\(RSS:\s+([\d.]+)MB,\s+CPU:\s+([\d.]+)%\)(?:\s+-\s+(.+))?/;

function parseWatchdogOutput(stdout: string): WatchdogCheckResult {
  const healthy = /ALL HEALTHY/i.test(stdout);
  const hungProcesses: WatchdogProcessInfo[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    const m = HUNG_PROCESS_RE.exec(line);
    if (m) {
      hungProcesses.push({
        pid: parseInt(m[1], 10),
        comm: m[2],
        rssMb: parseFloat(m[3]),
        cpuPercent: parseFloat(m[4]),
        hungReason: m[5],
      });
    }
  }

  return {
    healthy: healthy && hungProcesses.length === 0,
    timestamp: new Date().toISOString(),
    hungProcesses,
    stalledPrompts: [],
    rawOutput: stdout,
  };
}

function parseStatusOutput(stdout: string): DevopsStatusResult {
  const repoMatch = /Tracked repositories:\s*(\d+)/i.exec(stdout);
  const watchdogActive = /Watchdog:\s*active/i.test(stdout);
  const reportMatch = /Last report:\s*(\S+)/i.exec(stdout);

  return {
    trackedRepositoriesCount: repoMatch ? parseInt(repoMatch[1], 10) : 0,
    watchdogActive,
    lastReportTimestamp: reportMatch ? reportMatch[1] : undefined,
    rawOutput: stdout,
  };
}

function parseExtractOutput(stdout: string): TaskExtractResult {
  const totalMatch = /Total tasks found:\s*(\d+)/i.exec(stdout);
  const repositories: Record<string, number> = {};

  for (const line of stdout.split(/\r?\n/)) {
    // Matches: "  repo-alpha: 7 tasks"
    const m = /^\[extract\]\s+([^:]+):\s+(\d+)\s+tasks?/i.exec(line);
    if (m) {
      repositories[m[1].trim()] = parseInt(m[2], 10);
    }
  }

  return {
    totalTasksFound: totalMatch ? parseInt(totalMatch[1], 10) : 0,
    repositories,
    rawOutput: stdout,
  };
}

function parseSyncOutput(stdout: string): GithubSyncResult {
  const syncedMatch = /Synced tasks:\s*(\d+)/i.exec(stdout);
  const errors: string[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    if (/\[sync\].*ERROR:/i.test(line)) {
      errors.push(line.trim());
    }
  }

  return {
    syncedTasksCount: syncedMatch ? parseInt(syncedMatch[1], 10) : 0,
    errors,
    rawOutput: stdout,
  };
}

export class DevopsCliClient {
  private readonly cliPath: string;
  private readonly cwd: string | undefined;

  constructor(settings: CliSettings = {}) {
    this.cliPath = settings.cliPath ?? "opencode-devops";
    this.cwd = settings.cwd;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await run(this.cliPath, ["--version"], this.cwd, DEFAULT_TIMEOUT);
      return true;
    } catch {
      return false;
    }
  }

  async status(): Promise<DevopsStatusResult> {
    const stdout = await run(this.cliPath, ["status"], this.cwd, DEFAULT_TIMEOUT);
    return parseStatusOutput(stdout);
  }

  async runWatchdogCheck(): Promise<WatchdogCheckResult> {
    const stdout = await run(this.cliPath, ["watchdog", "check"], this.cwd, DEFAULT_TIMEOUT);
    return parseWatchdogOutput(stdout);
  }

  // ponytail: alias for runWatchdogCheck to satisfy EXPECTED OUTCOME interface
  watchdogCheck(): Promise<WatchdogCheckResult> {
    return this.runWatchdogCheck();
  }

  async extractTasks(): Promise<TaskExtractResult> {
    const stdout = await run(this.cliPath, ["extract", "tasks"], this.cwd, DEFAULT_TIMEOUT);
    return parseExtractOutput(stdout);
  }

  async syncGithub(): Promise<GithubSyncResult> {
    const stdout = await run(this.cliPath, ["sync", "github"], this.cwd, LONG_TIMEOUT);
    return parseSyncOutput(stdout);
  }

  async getReport(): Promise<string> {
    return run(this.cliPath, ["report"], this.cwd, LONG_TIMEOUT);
  }

  // ponytail: alias for getReport to satisfy EXPECTED OUTCOME interface
  generateReport(): Promise<string> {
    return this.getReport();
  }
}
