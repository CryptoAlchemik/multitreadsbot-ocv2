import type { I18nKey } from "../i18n/en.js";
import { t } from "../i18n/index.js";
import type { ServerGoalOpenChamberConfig } from "../server/types.js";
import { logger } from "../utils/logger.js";
import {
  deleteObjective,
  getObjective,
  getSessionGoal,
  patchSessionGoal,
  putObjective,
  type OpenChamberGoal,
  type OpenChamberGoalStatus,
} from "./openchamber-client.js";

export const GOAL_OBJECTIVE_MAX_LENGTH = 5000;
const GOAL_STATUS_PREVIEW_LENGTH = 500;

const GOAL_STATUS_KEYS: Record<OpenChamberGoalStatus, I18nKey> = {
  active: "goal.state.active",
  paused: "goal.state.paused",
  blocked: "goal.state.blocked",
  budgetLimited: "goal.state.budget_limited",
  complete: "goal.state.complete",
};

export interface GoalTarget {
  sessionId: string;
  directory: string;
}

export interface GoalActionResult {
  text: string;
  ok: boolean;
  objective?: string;
}

export type GoalAction =
  | { kind: "status" }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "clear" }
  | { kind: "set"; objective: string };

export function parseGoalAction(argumentsText: string): GoalAction {
  const text = argumentsText.trim();
  if (text === "") {
    return { kind: "status" };
  }
  if (text === "pause") {
    return { kind: "pause" };
  }
  if (text === "resume") {
    return { kind: "resume" };
  }
  if (text === "clear") {
    return { kind: "clear" };
  }

  return { kind: "set", objective: text };
}

async function readGoalObjective(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
  goal: OpenChamberGoal,
): Promise<string> {
  if (!goal.objectiveFile) {
    return goal.objective;
  }

  return (await getObjective(config, sessionId)) ?? "";
}

function truncateForStatus(text: string): string {
  if (text.length <= GOAL_STATUS_PREVIEW_LENGTH) {
    return text;
  }

  return `${text.slice(0, GOAL_STATUS_PREVIEW_LENGTH - 3)}...`;
}

/** Writes the objective file first; falls back to an inline objective when the file write fails. */
async function buildGoalRecord(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
  objective: string,
): Promise<OpenChamberGoal> {
  let objectiveFile = true;
  let inlineObjective = "";
  try {
    await putObjective(config, sessionId, objective);
  } catch (error) {
    logger.warn("[Goal] OpenChamber objective write failed, storing objective inline", error);
    objectiveFile = false;
    inlineObjective = objective.slice(0, GOAL_OBJECTIVE_MAX_LENGTH);
  }

  const now = Date.now();
  return {
    id: `${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    objective: inlineObjective,
    objectiveFile,
    status: "active",
    tokenBudget: null,
    tokensUsed: 0,
    turnsUsed: 0,
    blockedStreak: 0,
    note: "",
    statusReason: "",
    lastAccountedMessageID: "",
    createdAt: now,
    updatedAt: now,
  };
}

async function setGoal(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
  objective: string,
): Promise<GoalActionResult> {
  const goal = await buildGoalRecord(config, target.sessionId, objective);
  await patchSessionGoal(config, target.sessionId, target.directory, goal);
  return { text: t("goal.set"), ok: true, objective };
}

async function changeGoalStatus(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
  status: OpenChamberGoalStatus,
  statusReason: string,
  successKey: I18nKey,
): Promise<GoalActionResult> {
  const current = await getSessionGoal(config, target.sessionId, target.directory);
  if (!current) {
    return { text: t("goal.no_goal"), ok: false };
  }

  await patchSessionGoal(config, target.sessionId, target.directory, {
    status,
    statusReason,
    updatedAt: Date.now(),
  });
  const objective = status === "active" ? await readGoalObjective(config, target.sessionId, current) : undefined;
  return { text: t(successKey), ok: true, objective };
}

async function clearGoal(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
): Promise<GoalActionResult> {
  await patchSessionGoal(config, target.sessionId, target.directory, null);
  await deleteObjective(config, target.sessionId);
  return { text: t("goal.cleared"), ok: true };
}

async function buildStatusText(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
): Promise<GoalActionResult> {
  const goal = await getSessionGoal(config, target.sessionId, target.directory);
  if (!goal) {
    return { text: t("goal.no_goal"), ok: false };
  }

  const objective = await readGoalObjective(config, target.sessionId, goal);
  const lines = [t("goal.status_title", { status: t(GOAL_STATUS_KEYS[goal.status]) })];
  if (goal.statusReason) {
    lines.push(t("goal.status_reason", { reason: goal.statusReason }));
  }
  lines.push(t("goal.status_usage", { turns: goal.turnsUsed, tokens: goal.tokensUsed }));
  if (goal.tokenBudget) {
    lines.push(t("goal.status_budget", { budget: goal.tokenBudget }));
  }
  lines.push(t("goal.status_objective", { objective: truncateForStatus(objective) }));

  return { text: lines.join("\n"), ok: true };
}

/** Reads the stored objective without changing the goal; undefined when the session has no goal. */
export async function readOpenChamberGoalObjective(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
): Promise<string | undefined> {
  const goal = await getSessionGoal(config, target.sessionId, target.directory);
  if (!goal) {
    return undefined;
  }

  return readGoalObjective(config, target.sessionId, goal);
}

/** Runs a goal action against OpenChamber and returns the localized reply text and whether it succeeded. */
export async function runOpenChamberGoalAction(
  config: ServerGoalOpenChamberConfig,
  target: GoalTarget,
  action: GoalAction,
): Promise<GoalActionResult> {
  switch (action.kind) {
    case "status":
      return buildStatusText(config, target);
    case "set":
      return setGoal(config, target, action.objective);
    case "pause":
      return changeGoalStatus(config, target, "paused", "paused from telegram", "goal.paused");
    case "resume":
      return changeGoalStatus(config, target, "active", "resumed", "goal.resumed");
    case "clear":
      return clearGoal(config, target);
  }
}
