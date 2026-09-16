export interface DevopsSettings {
  enabled: boolean;
  checkIntervalMinutes: number;
  threadId?: number;
  pinnedMessageId?: number;
  cliPath?: string;
  cwd?: string;
}

export interface WatchdogProcessInfo {
  pid: number;
  comm: string;
  rssMb: number;
  cpuPercent: number;
  hungReason?: string;
}

export interface WatchdogCheckResult {
  healthy: boolean;
  timestamp: string;
  hungProcesses: WatchdogProcessInfo[];
  stalledPrompts: string[];
  rawOutput: string;
}

export interface DevopsStatusResult {
  trackedRepositoriesCount: number;
  watchdogActive: boolean;
  lastReportTimestamp?: string;
  rawOutput: string;
}

export interface TaskExtractResult {
  totalTasksFound: number;
  repositories: Record<string, number>;
  rawOutput: string;
}

export interface GithubSyncResult {
  syncedTasksCount: number;
  errors: string[];
  rawOutput: string;
}
