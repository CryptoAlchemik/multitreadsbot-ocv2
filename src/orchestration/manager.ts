import type { OpenCodeClientV2 } from "../opencode/client.js";
import type { ModelInfo } from "../model/types.js";
import {
  ORCHESTRATION_PERMISSION_CATEGORIES,
  getOrchestrationSettings,
  type OrchestrationPermissionCategory,
  type OrchestrationPermissionEffect,
  type OrchestrationSettings,
} from "../settings/manager.js";
import { logger } from "../utils/logger.js";

export const ORCHESTRATION_INSTRUCTION_KEY = "telegram-bot.orchestration";

export const DEFAULT_CUSTOM_PERMISSIONS: Record<
  OrchestrationPermissionCategory,
  OrchestrationPermissionEffect
> = {
  edit: "allow",
  shell: "ask",
  web: "allow",
  external_directory: "ask",
};

const CATEGORY_ACTIONS: Record<OrchestrationPermissionCategory, readonly string[]> = {
  edit: ["edit"],
  shell: ["shell"],
  web: ["webfetch", "websearch"],
  external_directory: ["external_directory"],
};

export interface SessionPermissionRule {
  action: string;
  resource: string;
  effect: OrchestrationPermissionEffect;
}

export function formatSubagentModelReference(model: ModelInfo): string {
  const base = `${model.providerID}/${model.modelID}`;
  return model.variant && model.variant !== "default" ? `${base}#${model.variant}` : base;
}

export function resolveCustomPermissions(
  settings: Pick<OrchestrationSettings, "customPermissions">,
): Record<OrchestrationPermissionCategory, OrchestrationPermissionEffect> {
  return { ...DEFAULT_CUSTOM_PERMISSIONS, ...settings.customPermissions };
}

// Sentinel rule marking the start of the bot-managed block. The action never matches a
// real tool, so it does not affect permission evaluation.
const ORCHESTRATION_RULES_MARKER: SessionPermissionRule = {
  action: ORCHESTRATION_INSTRUCTION_KEY,
  resource: "*",
  effect: "deny",
};

function isMarkerRule(rule: { action: string; resource: string }): boolean {
  return rule.action === ORCHESTRATION_RULES_MARKER.action && rule.resource === "*";
}

/**
 * Removes the bot-managed orchestration block, preserving rules configured elsewhere.
 */
export function stripOrchestrationPermissions(
  rules: readonly SessionPermissionRule[] | undefined,
): SessionPermissionRule[] {
  if (!rules) {
    return [];
  }
  const markerIndex = rules.findIndex(isMarkerRule);
  return (markerIndex === -1 ? rules : rules.slice(0, markerIndex)).map((rule) => ({ ...rule }));
}

export function buildOrchestrationPermissions(
  settings: OrchestrationSettings,
): SessionPermissionRule[] {
  return [{ ...ORCHESTRATION_RULES_MARKER }, ...buildOrchestrationRuleBlock(settings)];
}

function buildOrchestrationRuleBlock(settings: OrchestrationSettings): SessionPermissionRule[] {
  // Delegation must stay available, otherwise the orchestrator cannot work at all.
  const delegation: SessionPermissionRule = { action: "subagent", resource: "*", effect: "allow" };

  if (settings.permissionMode === "allow_all") {
    return [{ action: "*", resource: "*", effect: "allow" }, delegation];
  }

  const effects =
    settings.permissionMode === "custom"
      ? resolveCustomPermissions(settings)
      : Object.fromEntries(
          ORCHESTRATION_PERMISSION_CATEGORIES.map((category) => [category, "ask" as const]),
        );

  const rules = ORCHESTRATION_PERMISSION_CATEGORIES.flatMap((category) =>
    CATEGORY_ACTIONS[category].map((action) => ({
      action,
      resource: "*",
      effect: effects[category] as OrchestrationPermissionEffect,
    })),
  );

  return [...rules, delegation];
}

export function buildOrchestratorPrompt(settings: OrchestrationSettings): string {
  const lines = [
    "You are working STRICTLY as an ORCHESTRATOR in this session.",
    "",
    "CRITICAL CONSTRAINTS:",
    "- STRICT PROHIBITION ON DIRECT EXECUTION: You MUST NOT do implementation, coding, debugging, research, data extraction, or file editing yourself. NEVER attempt to solve tasks directly in this session. All tasks and substantive work MUST be delegated to subagents via the `subagent` tool (alias `task`).",
    "- STRICT PROHIBITION ON SHELL: You are STRICTLY FORBIDDEN from using the `shell` tool directly in this session. NEVER run shell/bash commands, scripts, CLI tools, or terminal operations yourself under any circumstances. Any and all command execution MUST be delegated to a subagent.",
    "",
    "ORCHESTRATION WORKFLOW:",
    "- Break the user's request into well-scoped, independent subtasks.",
    "- Delegate implementation, research, and verification work to subagents with the `subagent` tool (alias `task`).",
    "- Give every subagent a self-contained prompt: goal, relevant files/paths, constraints, and the expected result format. Subagents do not see this conversation.",
    "- Run independent subtasks in parallel when possible; run dependent ones sequentially.",
    "- Review and verify subagent results, resolve conflicts, and integrate them into one coherent answer.",
    "- You may only perform minimal read-only inspection (e.g. reading a short file or checking project status) solely to formulate accurate subagent prompts. All actual work must be performed by subagents.",
    "- Report progress and the final summary to the user concisely.",
  ];

  if (settings.subagentModel) {
    const reference = formatSubagentModelReference(settings.subagentModel);
    lines.push(
      `- ALWAYS pass \`model: "${reference}"\` in every subagent call so subagents run on ${reference}, unless the user explicitly asks for another model.`,
    );
  } else {
    lines.push(
      "- Do not pass the `model` parameter to subagent calls unless the user asks; subagents use their default model.",
    );
  }

  if (settings.goalFlow !== false) {
    lines.push("", ...buildGoalFlowLines(settings));
  }

  return lines.join("\n");
}

export const GOAL_MARKER_OPEN = "[[GOAL]]";
export const GOAL_MARKER_CLOSE = "[[/GOAL]]";

function buildGoalFlowLines(settings: OrchestrationSettings): string[] {
  const modelLabel = settings.subagentModel
    ? formatSubagentModelReference(settings.subagentModel)
    : "the session's current model";
  return [
    "GOAL FLOW (mandatory for every new task):",
    `1. BEFORE delegating anything, tell the user in a short message: the model subagents will run on (${modelLabel}), how many subagents you will launch, and the exact task of each one.`,
    "2. Launch the subagents.",
    "3. Right after launching, propose 2-4 options of acceptance criteria that would count as success for the task, and ask the user to pick or adjust them (use the `question` tool). Wait for the answer.",
    `4. Once the user has agreed, end your message with exactly one block: ${GOAL_MARKER_OPEN}the agreed objective and acceptance criteria${GOAL_MARKER_CLOSE}. The bot sets this text as the session /goal. Emit this block only after the user's agreement, never in examples or when merely describing the flow.`,
    "5. Keep working until every agreed criterion is verified with evidence; do not report completion earlier.",
  ];
}

/** Returns the objective from the first goal marker block, or undefined when there is none. */
export function extractGoalObjective(text: string): string | undefined {
  const start = text.indexOf(GOAL_MARKER_OPEN);
  if (start === -1) {
    return undefined;
  }
  const contentStart = start + GOAL_MARKER_OPEN.length;
  const end = text.indexOf(GOAL_MARKER_CLOSE, contentStart);
  if (end === -1) {
    return undefined;
  }
  const objective = text.slice(contentStart, end).trim();
  return objective === "" ? undefined : objective;
}

function buildSignature(settings: OrchestrationSettings | undefined): string {
  return settings?.enabled ? JSON.stringify(settings) : "disabled";
}

const appliedSignatureBySession = new Map<string, string>();

function sessionCacheKey(serverId: string, sessionID: string): string {
  return `${serverId}:${sessionID}`;
}

/**
 * Applies (or removes) orchestration instructions and permission rules on a session.
 * Calls are skipped when the session already has the same orchestration state.
 */
export async function syncSessionOrchestration(
  client: OpenCodeClientV2,
  serverId: string,
  sessionID: string,
  settings: OrchestrationSettings | undefined,
  options: { force?: boolean } = {},
): Promise<void> {
  const cacheKey = sessionCacheKey(serverId, sessionID);
  const signature = buildSignature(settings);
  if (!options.force && appliedSignatureBySession.get(cacheKey) === signature) {
    return;
  }

  const session = await client.session.get({ sessionID });
  const currentRules = (session.permissions ?? []) as readonly SessionPermissionRule[];
  const baseRules = stripOrchestrationPermissions(currentRules);

  if (settings?.enabled) {
    await client.session.instructions.entry.put({
      sessionID,
      key: ORCHESTRATION_INSTRUCTION_KEY,
      value: buildOrchestratorPrompt(settings),
    });
    await client.session.update({
      sessionID,
      permissions: [...baseRules, ...buildOrchestrationPermissions(settings)],
    });
    logger.info(
      `[Orchestration] Enabled for session=${sessionID}, permissionMode=${settings.permissionMode}`,
    );
  } else {
    const entries = await client.session.instructions.entry.list({ sessionID });
    const hasEntry = entries.some((entry) => entry.key === ORCHESTRATION_INSTRUCTION_KEY);
    if (hasEntry) {
      await client.session.instructions.entry.remove({
        sessionID,
        key: ORCHESTRATION_INSTRUCTION_KEY,
      });
    }
    if (baseRules.length !== currentRules.length) {
      await client.session.update({ sessionID, permissions: baseRules });
    }
    if (hasEntry || baseRules.length !== currentRules.length) {
      logger.info(`[Orchestration] Disabled for session=${sessionID}`);
    }
  }

  appliedSignatureBySession.set(cacheKey, signature);
}

/**
 * Best-effort sync used before prompting; errors are logged and never block the prompt.
 */
export async function syncSessionOrchestrationForScope(
  client: OpenCodeClientV2,
  serverId: string,
  sessionID: string,
  scopeKey: string,
): Promise<void> {
  try {
    await syncSessionOrchestration(client, serverId, sessionID, getOrchestrationSettings(scopeKey));
  } catch (error) {
    logger.warn(`[Orchestration] Failed to sync session=${sessionID}, scope=${scopeKey}`, error);
  }
}

export function __resetOrchestrationCacheForTests(): void {
  appliedSignatureBySession.clear();
}
