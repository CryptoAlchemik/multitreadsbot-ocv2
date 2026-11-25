import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  DevopsSettings,
  DiscoverResult,
  DevopsStatusResult,
  DynamicModelCheckResult,
  DynamicModelError,
  DynamicModelPluginStatus,
  GithubSyncResult,
  TaskExtractResult,
  WatchdogCheckResult,
  WatchdogEvent,
} from "./types.js";
import { parseTriageCandidateOutput } from "./triage-actions.js";
import { parsePtyCandidateOutput } from "./pty-actions.js";
import type { PtyCandidate } from "./pty-actions.js";

type CliSettings = Pick<DevopsSettings, "cliPath" | "cwd">;

export const DEFAULT_DEVOPS_ROOT = "/var/opt/opencode-devops";
export const DEFAULT_DEVOPS_CLI_PATH = `${DEFAULT_DEVOPS_ROOT}/bin/opencode-devops`;

const DEFAULT_TIMEOUT = 30_000;
const WATCHDOG_TIMEOUT = 180_000;
const LONG_TIMEOUT = 120_000;
const SYNC_TIMEOUT = 600_000;

/** The CLI shells out to `gh`; its auth lives in /root/.config/gh, not under OpenCode's XDG dir. */
export const DEFAULT_GH_CONFIG_DIR = "/root/.config/gh";

function cliEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GH_CONFIG_DIR: process.env.GH_CONFIG_DIR ?? DEFAULT_GH_CONFIG_DIR };
}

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
      { cwd, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: cliEnv() },
      (error, stdout, stderr) => {
        if (error) {
          const details = String(stderr ?? "").trim() || String(stdout ?? "").trim();
          if (details) {
            error.message = `${error.message}\n${details.slice(-500)}`;
          }
          Object.assign(error, { stdout: String(stdout ?? "") });
          reject(error);
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

const WATCHDOG_EVENT_RE =
  /^(\S+):\s+(\S+)\s+pid=(\d+)\s+reasons=(\S*)(?:\s+consecutive=(\d+))?\s*$/;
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
        ...(match[5] ? { consecutive: Number.parseInt(match[5], 10) } : {}),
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
    activeTasks: readOptionalNumberField(stdout, "active tasks"),
    trackedIssues: readOptionalNumberField(stdout, "tracked issues"),
    lastSync: /^last sync:\s*(\S+)/mi.exec(stdout)?.[1],
    boardsUrl: /^boards:\s*(https?:\/\/\S+)/mi.exec(stdout)?.[1],
    rawOutput: stdout,
  };
}

function readOptionalNumberField(stdout: string, field: string): number | undefined {
  const match = new RegExp(`^${field}:\\s*(\\d+)`, "mi").exec(stdout);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

export function parseDiscoverOutput(stdout: string): DiscoverResult {
  const total = /wrote\s+(\d+)\s+projects?/i.exec(stdout);
  const repos = /with github repo:\s*(\d+)\s+without:\s*(\d+)/i.exec(stdout);
  return {
    projects: total ? Number.parseInt(total[1], 10) : 0,
    withRepo: repos ? Number.parseInt(repos[1], 10) : 0,
    withoutRepo: repos ? Number.parseInt(repos[2], 10) : 0,
    rawOutput: stdout,
  };
}

export function parseExtractOutput(stdout: string): TaskExtractResult {
  const match = /extracted\s+(\d+)\s+tasks?\s+to\s+(\S+)/i.exec(stdout);
  const byStatus: Record<string, number> = {};
  const statusLine = /^by status:\s*(.*)$/mi.exec(stdout)?.[1] ?? "";
  for (const pair of statusLine.split(/\s+/)) {
    const [key, value] = pair.split("=");
    if (key && value && /^\d+$/.test(value)) {
      byStatus[key] = Number.parseInt(value, 10);
    }
  }
  return {
    extractedTasks: match ? Number.parseInt(match[1], 10) : 0,
    outputPath: match?.[2],
    byStatus,
    withoutRepo: readNumberField(stdout, "without github repo"),
    rawOutput: stdout,
  };
}

export function parseSyncOutput(stdout: string): GithubSyncResult {
  const match =
    /\[(DRY RUN|LIVE)\]\s+created=(\d+)\s+updated=(\d+)\s+skipped=(\d+)\s+errors=(\d+)(?:\s+unchanged=(\d+))?/.exec(
      stdout,
    );
  const lines = stdout.split(/\r?\n/).map((line) => line.trim());
  const valuesAfter = (prefix: string): string[] =>
    lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length).trim());
  return {
    dryRun: match ? match[1] === "DRY RUN" : true,
    created: match ? Number.parseInt(match[2], 10) : 0,
    updated: match ? Number.parseInt(match[3], 10) : 0,
    skipped: match ? Number.parseInt(match[4], 10) : 0,
    errors: match ? Number.parseInt(match[5], 10) : 0,
    unchanged: match?.[6] ? Number.parseInt(match[6], 10) : 0,
    changes: [...valuesAfter("created:"), ...valuesAfter("updated:")],
    issuesDisabled: valuesAfter("issues disabled:").map((value) => value.split(/\s+/)[0]),
    errorLines: [...valuesAfter("error:"), ...valuesAfter("board error:")],
    boards: valuesAfter("boards:")[0],
    rawOutput: stdout,
  };
}

export function parseDynamicModelOutput(stdout: string): DynamicModelCheckResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`Failed to parse dynamic-model output as JSON: ${String(err)}\nRaw output: ${stdout.slice(0, 500)}`);
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Invalid dynamic-model JSON root: expected object");
  }

  const healthy = Boolean(Reflect.get(parsed, "healthy"));
  const rawStatus = Reflect.get(parsed, "status");
  const status: DynamicModelPluginStatus =
    rawStatus === "active" || rawStatus === "failed" || rawStatus === "missing" ? rawStatus : "missing";

  const rawErrors = Reflect.get(parsed, "errors");
  const errors: DynamicModelError[] = Array.isArray(rawErrors)
    ? rawErrors.flatMap((item: unknown): DynamicModelError[] => {
        if (typeof item === "object" && item !== null) {
          const source = Reflect.get(item, "source");
          const level = Reflect.get(item, "level");
          const message = Reflect.get(item, "message");
          const timestamp = Reflect.get(item, "timestamp");
          return [
            {
              source: typeof source === "string" && ["plugin", "journal", "log", "cliproxy", "opencode"].includes(source) ? (source as DynamicModelError["source"]) : "plugin",
              level: level === "warn" ? "warn" : "error",
              message: typeof message === "string" ? message : String(item),
              ...(typeof timestamp === "string" ? { timestamp } : {}),
            },
          ];
        }
        if (typeof item === "string") {
          return [{ source: "plugin", level: "error", message: item }];
        }
        return [];
      })
    : [];

  const rawNewModels = Reflect.get(parsed, "new_models");
  const newModels: string[] = Array.isArray(rawNewModels)
    ? rawNewModels.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];

  const rawTotal = Reflect.get(parsed, "total_models");
  const totalModels = typeof rawTotal === "number" && Number.isSafeInteger(rawTotal) && rawTotal >= 0 ? rawTotal : 0;

  return {
    healthy,
    status,
    errors,
    newModels,
    totalModels,
  };
}

/**
 * Thin wrapper around the `opencode-devops` CLI (/var/opt/opencode-devops).
 * The live watchdog and the periodic GitHub sync run from their own systemd
 * timers; the bot previews the sync and pushes it live only on an explicit
 * operator confirmation.
 */
export class DevopsCliClient {
  private readonly cliPath: string;
  private readonly cwd: string;
  private readonly watchdogConfigPath: string;
  private readonly dbPath: string;

  constructor(settings: CliSettings = {}) {
    this.cliPath = settings.cliPath ?? DEFAULT_DEVOPS_CLI_PATH;
    this.cwd = settings.cwd ?? DEFAULT_DEVOPS_ROOT;
    this.watchdogConfigPath = path.join(this.cwd, "config", "watchdog.json");
    this.dbPath = "/root/.local/share/opencode/opencode.db";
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
    const stdout = await run(this.cliPath, ["watchdog-check"], this.cwd, WATCHDOG_TIMEOUT);
    return parseWatchdogOutput(stdout);
  }

  async dynamicModelCheck(): Promise<DynamicModelCheckResult> {
    const stdout = await run(this.cliPath, ["dynamic-model", "check", "--json"], this.cwd, DEFAULT_TIMEOUT);
    return parseDynamicModelOutput(stdout);
  }

  async triageCandidates(): Promise<readonly { readonly sessionId: string; readonly model: string | null; readonly sinceMs: number }[]> {
    const stdout = await run(this.cliPath, ["triage", "candidates", "--json", "--config", this.watchdogConfigPath, "--db", this.dbPath], this.cwd, DEFAULT_TIMEOUT);
    return parseTriageCandidateOutput(stdout);
  }

  async triagePtyCandidates(): Promise<readonly PtyCandidate[]> {
    const stdout = await run(this.cliPath, ["triage", "pty-candidates", "--json", "--config", this.watchdogConfigPath, "--db", this.dbPath], this.cwd, DEFAULT_TIMEOUT);
    return parsePtyCandidateOutput(stdout);
  }

  async triageAnalyze(sessionId: string, model: string, currentModel: string): Promise<string> {
    const stdout = await run(this.cliPath, ["triage", "analyze", "--session", sessionId,
      "--model", model, "--current-model", currentModel, "--config", this.watchdogConfigPath,
      "--db", this.dbPath], this.cwd, DEFAULT_TIMEOUT);
    const parsed: unknown = JSON.parse(stdout);
    const analysis = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "analysis") : undefined;
    return typeof analysis === "string" && analysis.trim()
      ? analysis.slice(0, 1200)
      : "Analysis unavailable; manual review required.";
  }

  async discover(): Promise<DiscoverResult> {
    const stdout = await run(this.cliPath, ["discover"], this.cwd, LONG_TIMEOUT);
    return parseDiscoverOutput(stdout);
  }

  async extractTasks(): Promise<TaskExtractResult> {
    const stdout = await run(this.cliPath, ["extract-tasks"], this.cwd, LONG_TIMEOUT);
    return parseExtractOutput(stdout);
  }

  async syncGithubPreview(): Promise<GithubSyncResult> {
    const stdout = await run(
      this.cliPath,
      ["sync-github", "--sync-projects", "--dry-run"],
      this.cwd,
      LONG_TIMEOUT,
    );
    return parseSyncOutput(stdout);
  }

  /** Creates/updates GitHub issues and places them on the project boards. */
  async syncGithubLive(): Promise<GithubSyncResult> {
    try {
      const stdout = await run(this.cliPath, ["sync-github", "--sync-projects"], this.cwd, SYNC_TIMEOUT);
      return parseSyncOutput(stdout);
    } catch (error) {
      // Exit code 1 means "finished with per-task errors"; the summary is still on stdout.
      const stdout = (error as { stdout?: unknown }).stdout;
      if (typeof stdout === "string" && /\[(?:DRY RUN|LIVE)\]\s+created=/.test(stdout)) {
        return parseSyncOutput(stdout);
      }
      throw error;
    }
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
