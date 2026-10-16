export const ORCHESTRATOR_MODES = ["manual", "auto"] as const;
export type OrchestratorMode = (typeof ORCHESTRATOR_MODES)[number];

export const ORCHESTRATOR_AUTONOMY_LEVELS = ["propose", "autonomous"] as const;
export type OrchestratorAutonomy = (typeof ORCHESTRATOR_AUTONOMY_LEVELS)[number];

export const ORCHESTRATOR_PRIORITY_LEVELS = ["high", "normal", "low", "paused"] as const;
export type OrchestratorPriorityLevel = (typeof ORCHESTRATOR_PRIORITY_LEVELS)[number];

export interface OrchestratorSettings {
  enabled: boolean;
  mode: OrchestratorMode;
  checkIntervalMinutes: number;
  /** Forum chat that hosts the orchestrator topic. */
  chatId?: number;
  threadId?: number;
  pinnedMessageId?: number;
  sessionId?: string;
  serverId?: string;
  directory?: string;
  lastDigestSignature?: string;
  autonomy: OrchestratorAutonomy;
  /** Keyed by project directory (or repo). */
  priorities: Record<string, OrchestratorPriorityLevel>;
}
