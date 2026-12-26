import type { CommandContext, Context } from "grammy";
import { config } from "../../config.js";
import { t } from "../../i18n/index.js";
import {
  getScopeFromContext,
  getScopeKeyFromContext,
  getThreadSendOptions,
  SCOPE_CONTEXT,
} from "../scope.js";
import { BOT_I18N_KEY, CHAT_TYPE } from "../constants.js";
import { getCurrentProject } from "../../settings/manager.js";
import { getCurrentSession } from "../../session/manager.js";
import { getClientForScope } from "../../server/client-scope.js";
import { startAssistantRun, clearAssistantRun } from "../assistant-run-dispatch.js";
import { getStoredAgent, resolveProjectAgent } from "../../agent/manager.js";
import { getStoredModel } from "../../model/manager.js";
import { applySessionSelection } from "../../opencode/session/selection.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import { logger } from "../../utils/logger.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { persistSessionDeliveryOrigin } from "../../topic/manager.js";

export interface KitCommandDeps {
  readonly ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
}

const QUALITY_ARGUMENTS = ["status", "estimate"] as const;
type QualityArgument = (typeof QUALITY_ARGUMENTS)[number];

function isQualityArgument(value: string): value is QualityArgument {
  return QUALITY_ARGUMENTS.some((argument) => argument === value);
}

function isGeneralTopic(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  return ctx.chat?.type === CHAT_TYPE.SUPERGROUP && scope?.context === SCOPE_CONTEXT.GROUP_GENERAL;
}

async function dispatchKitCommand(
  ctx: Context,
  deps: KitCommandDeps,
  commandName: "kit/status" | "kit/quality",
  args: string,
): Promise<void> {
  if (!ctx.chat || !ctx.from || !config.telegram.allowedUserIds.includes(ctx.from.id)) {
    await ctx.reply(
      t("commands.not_available_from_chat"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
    return;
  }
  const threadId = getScopeFromContext(ctx)?.threadId ?? null;
  if (isGeneralTopic(ctx)) {
    await ctx.reply(t(BOT_I18N_KEY.GROUP_GENERAL_PROMPTS_DISABLED), getThreadSendOptions(threadId));
    return;
  }
  const scopeKey = getScopeKeyFromContext(ctx);
  const project = getCurrentProject(scopeKey);
  const session = getCurrentSession(scopeKey);
  if (!project || !session) {
    await ctx.reply(t("bot.project_not_selected"), getThreadSendOptions(threadId));
    return;
  }
  const { client, serverId } = await getClientForScope(scopeKey);
  if ((await client.session.active())[session.id]) {
    await ctx.reply(t("bot.session_busy"), getThreadSendOptions(threadId));
    return;
  }
  await deps.ensureEventSubscription(serverId, session.directory);
  summaryAggregator.setSession({ serverId, sessionId: session.id });
  await ctx.reply(
    t("commands.executing", { command: `/${commandName}${args ? ` ${args}` : ""}` }),
    getThreadSendOptions(threadId),
  );
  await persistSessionDeliveryOrigin({
    serverId,
    sessionId: session.id,
    chatId: ctx.chat.id,
    threadId,
    scopeKey,
    ...(ctx.message?.message_id === undefined ? {} : { messageId: ctx.message.message_id }),
  });
  const agent = await resolveProjectAgent(getStoredAgent(scopeKey), scopeKey);
  const model = getStoredModel(scopeKey);
  await applySessionSelection(client, session.id, {
    agent,
    providerID: model.providerID,
    modelID: model.modelID,
    variant: model.variant,
  });
  safeBackgroundTask({
    taskName: "kit.session.command",
    task: async () => {
      const route = { serverId, sessionId: session.id };
      startAssistantRun(route, { agent, model });
      try {
        await client.session.command({ sessionID: session.id, name: commandName, text: args });
      } catch (error) {
        clearAssistantRun(route, "kit_command_dispatch_failed");
        throw error;
      }
    },
    onSuccess: () => logger.info(`[Kit] command completed: command=/${commandName}`),
    onError: (error) => {
      logger.error("[Kit] command failed", { commandName }, error);
      void ctx.reply(t("commands.execute_error"), getThreadSendOptions(threadId));
    },
  });
}

export async function kitStatusCommand(
  ctx: CommandContext<Context>,
  deps: KitCommandDeps,
): Promise<void> {
  await dispatchKitCommand(ctx, deps, "kit/status", "");
}

export async function kitQualityCommand(
  ctx: CommandContext<Context>,
  deps: KitCommandDeps,
): Promise<void> {
  const args = typeof ctx.match === "string" ? ctx.match.trim() : "";
  if (!isQualityArgument(args)) {
    await ctx.reply(
      t("commands.not_available_from_chat"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
    return;
  }
  await dispatchKitCommand(ctx, deps, "kit/quality", args);
}
