import { Context, type Bot, type CommandContext } from "grammy";
import type { Update } from "grammy/types";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { extractGoalObjective } from "../orchestration/manager.js";
import { getOrchestrationSettings } from "../settings/manager.js";
import { logger } from "../utils/logger.js";
import { goalFailureReporters } from "./commands/goal-failure.js";
import { getScopeFromKey, getThreadSendOptions, SCOPE_CONTEXT } from "./scope.js";

export interface OrchestratorGoalTarget {
  chatId: number;
  threadId: number | null;
  scopeKey: string;
}

type GoalCommandHandler = (ctx: CommandContext<Context>) => Promise<void>;

const handledMessages = new Set<string>();
const MAX_HANDLED_MESSAGES = 500;

function rememberHandled(key: string): boolean {
  if (handledMessages.has(key)) {
    return false;
  }
  handledMessages.add(key);
  if (handledMessages.size > MAX_HANDLED_MESSAGES) {
    const oldest = handledMessages.values().next().value;
    if (oldest !== undefined) {
      handledMessages.delete(oldest);
    }
  }
  return true;
}

function buildGoalUpdate(target: OrchestratorGoalTarget, objective: string): Update {
  const from = { id: config.telegram.allowedUserId, is_bot: false, first_name: "orchestrator" };
  const base = {
    message_id: 0,
    date: Math.floor(Date.now() / 1000),
    from,
    text: `/goal ${objective}`,
  };
  const isPrivate = getScopeFromKey(target.scopeKey)?.context === SCOPE_CONTEXT.DM;

  if (isPrivate) {
    return {
      update_id: 0,
      message: {
        ...base,
        chat: { id: target.chatId, type: "private", first_name: "orchestrator" },
      },
    };
  }

  return {
    update_id: 0,
    message: {
      ...base,
      chat: { id: target.chatId, type: "supergroup", title: "orchestrator" },
      ...(target.threadId !== null
        ? { message_thread_id: target.threadId, is_topic_message: true }
        : {}),
    },
  };
}

/**
 * Sets the session goal through the regular /goal command when an orchestrated assistant
 * message carries a goal marker block. Does nothing when the goal flow is off.
 */
export async function applyOrchestratorGoalMarker(params: {
  bot: Bot<Context>;
  goalCommand: GoalCommandHandler;
  target: OrchestratorGoalTarget;
  messageKey: string;
  text: string;
}): Promise<void> {
  const { bot, goalCommand, target, messageKey, text } = params;
  const settings = getOrchestrationSettings(target.scopeKey);
  if (!settings?.enabled || settings.goalFlow === false) {
    return;
  }

  const objective = extractGoalObjective(text);
  if (objective === undefined || !rememberHandled(messageKey)) {
    return;
  }

  logger.info(`[Orchestration] Setting session goal from marker, scope=${target.scopeKey}`);
  const ctx = new Context(buildGoalUpdate(target, objective), bot.api, bot.botInfo);
  Object.assign(ctx, { match: objective });

  const reasons: string[] = [];
  goalFailureReporters.set(ctx, (reason) => reasons.push(reason));
  try {
    await goalCommand(ctx as CommandContext<Context>);
  } catch (error) {
    reasons.push(error instanceof Error && error.message ? error.message : String(error));
  }

  if (reasons.length > 0) {
    logger.warn(`[Orchestration] Goal from marker was not set: ${reasons.join("; ")}`);
    await bot.api
      .sendMessage(
        target.chatId,
        t("orchestration.goal.failed", { reason: reasons.join("; "), objective }),
        getThreadSendOptions(target.threadId),
      )
      .catch((error) => {
        logger.warn("[Orchestration] Failed to send goal failure warning", error);
      });
  }
}
