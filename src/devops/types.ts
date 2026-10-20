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
  action: string;
  kind: string;
  pid: number;
  reasons: string[];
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
  rawOutput: string;
}

export interface TaskExtractResult {
  extractedTasks: number;
  outputPath?: string;
  rawOutput: string;
}

export interface GithubSyncResult {
  dryRun: boolean;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  rawOutput: string;
}
