export interface DevopsSettings {
  enabled: boolean;
  checkIntervalMinutes: number;
  /** Forum chat that hosts the DevOps topic; lets the watchdog start at boot. */
  chatId?: number;
  threadId?: number;
  pinnedMessageId?: number;
  cliPath?: string;
  cwd?: string;
}

/** One `watchdog-check` event line: `<action>: <kind> pid=<pid> reasons=<a,b>`. */
export interface WatchdogEvent {
  readonly action: string;
  readonly kind: string;
  readonly pid: number;
  readonly reasons: readonly string[];
  readonly consecutive?: number;
}

export interface WatchdogCheckResult {
  healthy: boolean;
  timestamp: string;
  checked: number;
  targets: number;
  events: WatchdogEvent[];
  rawOutput: string;
}

export interface DevopsStatusResult {
  projects: number;
  tasks: number;
  blocked: number;
  watchdogConfigPresent: boolean;
  systemdUnits?: string;
  activeTasks?: number;
  trackedIssues?: number;
  lastSync?: string;
  boardsUrl?: string;
  rawOutput: string;
}

export interface DiscoverResult {
  projects: number;
  withRepo: number;
  withoutRepo: number;
  rawOutput: string;
}

export interface TaskExtractResult {
  extractedTasks: number;
  outputPath?: string;
  byStatus: Record<string, number>;
  withoutRepo: number;
  rawOutput: string;
}

export interface GithubSyncResult {
  dryRun: boolean;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  unchanged: number;
  /** `created:`/`updated:` lines: repo plus issue URL (live) or task title (dry run). */
  changes: string[];
  issuesDisabled: string[];
  errorLines: string[];
  boards?: string;
  rawOutput: string;
}

export type DynamicModelPluginStatus = "active" | "failed" | "missing";

export interface DynamicModelError {
  readonly source: "plugin" | "journal" | "log" | "cliproxy" | "opencode";
  readonly level: "warn" | "error";
  readonly message: string;
  readonly timestamp?: string;
}

export interface DynamicModelCheckResult {
  readonly healthy: boolean;
  readonly status: DynamicModelPluginStatus;
  readonly errors: readonly DynamicModelError[];
  readonly newModels: readonly string[];
  readonly totalModels: number;
}
