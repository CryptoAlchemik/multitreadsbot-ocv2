import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  DevopsSettings,
  DevopsStatusResult,
  GithubSyncResult,
  TaskExtractResult,
  WatchdogCheckResult,
  WatchdogEvent,
} from "./types.js";

type CliSettings = Pick<DevopsSettings, "cliPath" | "cwd">;

export const DEFAULT_DEVOPS_ROOT = "/var/opt/opencode-devops";
export const DEFAULT_DEVOPS_CLI_PATH = `${DEFAULT_DEVOPS_ROOT}/bin/opencode-devops`;

const DEFAULT_TIMEOUT = 30_000;
const LONG_TIMEOUT = 120_000;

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
        resolve(String(stdout));
      },
    );
  });
}

const WATCHDOG_EVENT_RE = /^(\w+):\s+(\S+)\s+pid=(\d+)\s+reasons=(\S*)\s*$/;
const WATCHDOG_SUMMARY_RE = /^\[(?:DRY RUN|LIVE)\]\s+checked=(\d+)\s+targets=(\d+)\s+events=(\d+)/m;

export function parseWatchdogOutput(stdout: string): WatchdogCheckResult {
  const events: WatchdogEvent[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = WATCHDOG_EVENT_RE.exec(line.trim());
    if (match) {
      events.push({
        action: match[1],
        kind: match[2],
        pid: Number.parseInt(match[3], 10),
        reasons: match[4] ? match[4].split(",").filter(Boolean) : [],
      });
    }
  }

  const summary = WATCHDOG_SUMMARY_RE.exec(stdout);
  return {
    healthy: events.length === 0,
    timestamp: new Date().toISOString(),
    checked: summary ? Number.parseInt(summary[1], 10) : 0,
    targets: summary ? Number.parseInt(summary[2], 10) : 0,
    events,
    rawOutput: stdout,
  };
}

function readNumberField(stdout: string, field: string): number {
  const match = new RegExp(`^${field}:\\s*(\\d+)`, "mi").exec(stdout);
  return match ? Number.parseInt(match[1], 10) : 0;
}

export function parseStatusOutput(stdout: string): DevopsStatusResult {
  const unitsMatch = /^systemd units:\s*(\S+)/mi.exec(stdout);
  return {
    projects: readNumberField(stdout, "projects"),
    tasks: readNumberField(stdout, "tasks"),
    blocked: readNumberField(stdout, "blocked"),
    watchdogConfigPresent: /^watchdog config:\s*present/mi.test(stdout),
    systemdUnits: unitsMatch?.[1],
    rawOutput: stdout,
  };
}

export function parseExtractOutput(stdout: string): TaskExtractResult {
  const match = /extracted\s+(\d+)\s+tasks?\s+to\s+(\S+)/i.exec(stdout);
  return {
    extractedTasks: match ? Number.parseInt(match[1], 10) : 0,
    outputPath: match?.[2],
    rawOutput: stdout,
  };
}

export function parseSyncOutput(stdout: string): GithubSyncResult {
  const match =
    /\[(DRY RUN|LIVE)\]\s+created=(\d+)\s+updated=(\d+)\s+skipped=(\d+)\s+errors=(\d+)/.exec(stdout);
  return {
    dryRun: match ? match[1] === "DRY RUN" : true,
    created: match ? Number.parseInt(match[2], 10) : 0,
    updated: match ? Number.parseInt(match[3], 10) : 0,
    skipped: match ? Number.parseInt(match[4], 10) : 0,
    errors: match ? Number.parseInt(match[5], 10) : 0,
    rawOutput: stdout,
  };
}

/**
 * Thin wrapper around the `opencode-devops` CLI (/var/opt/opencode-devops).
 * Mutating operations default to dry-run: the live watchdog runs from its own
 * systemd timer and GitHub sync must not create issues from a button press.
 */
export class DevopsCliClient {
  private readonly cliPath: string;
  private readonly cwd: string;

  constructor(settings: CliSettings = {}) {
    this.cliPath = settings.cliPath ?? DEFAULT_DEVOPS_CLI_PATH;
    this.cwd = settings.cwd ?? DEFAULT_DEVOPS_ROOT;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await run(this.cliPath, ["status"], this.cwd, DEFAULT_TIMEOUT);
      return true;
    } catch {
      return false;
    }
  }

  async status(): Promise<DevopsStatusResult> {
    const stdout = await run(this.cliPath, ["status"], this.cwd, DEFAULT_TIMEOUT);
    return parseStatusOutput(stdout);
  }

  async watchdogCheck(): Promise<WatchdogCheckResult> {
    const stdout = await run(this.cliPath, ["watchdog-check", "--dry-run"], this.cwd, DEFAULT_TIMEOUT);
    return parseWatchdogOutput(stdout);
  }

  async extractTasks(): Promise<TaskExtractResult> {
    const stdout = await run(this.cliPath, ["extract-tasks"], this.cwd, LONG_TIMEOUT);
    return parseExtractOutput(stdout);
  }

  async syncGithubPreview(): Promise<GithubSyncResult> {
    const stdout = await run(this.cliPath, ["sync-github", "--dry-run"], this.cwd, LONG_TIMEOUT);
    return parseSyncOutput(stdout);
  }

  async generateReport(since = "24h"): Promise<string> {
    const stdout = await run(this.cliPath, ["report", "--since", since], this.cwd, LONG_TIMEOUT);
    const match = /wrote report to\s+(\S+)/i.exec(stdout);
    if (!match) {
      return stdout;
    }
    const reportPath = path.isAbsolute(match[1]) ? match[1] : path.join(this.cwd, match[1]);
    return readFile(reportPath, "utf8");
  }
}
