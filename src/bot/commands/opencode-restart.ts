import { type Api, type CommandContext, type Context } from "grammy";
import { t } from "../../i18n/index.js";
import { processManager } from "../../process/manager.js";
import { formatServerLabel } from "../../server/labels.js";
import { serverManagementManager } from "../../server/management.js";
import {
  getRemoteServerAlias,
  isRemoteStackServer,
  remoteServerAvailabilityManager,
  type ServerAvailabilityResult,
} from "../../server/availability.js";
import { requiresServerConfirmation } from "../../server/policy.js";
import { loadServerRegistry } from "../../server/registry.js";
import { resolveCurrentServerId } from "../../server/scope.js";
import type { ServerConfig } from "../../server/types.js";
import {
  clearPendingRestartNotice,
  getPendingRestartNotice,
  setPendingRestartNotice,
} from "../../settings/manager.js";
import { logger } from "../../utils/logger.js";
import { requestServerConfirmation } from "../handlers/server-confirmation.js";
import {
  type ConversationScope,
  getChatActionThreadOptions,
  getScopeFromContext,
  getScopeKeyFromContext,
} from "../scope.js";
import { sendBotText } from "../utils/telegram-text.js";

function isServeMode(ctx: CommandContext<Context>): boolean {
  const text = ctx.message?.text ?? "";
  const args = text.split(/\s+/).slice(1);
  return args.includes("serve");
}

async function restartServe(ctx: CommandContext<Context>): Promise<void> {
  const statusMessage = await ctx.reply(t("opencode_restart.restarting"));
  const result = await processManager.restart();

  if (!result.success) {
    await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, t("opencode_restart.error"));
    return;
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMessage.message_id,
    t("opencode_start.success", {
      pid: String(processManager.getPID() ?? "-"),
      version: t("common.unknown"),
    }),
  );
  logger.info("[Bot] OpenCode serve restart requested");
}

// A local stack restart stops this bot process, so its completion notice is persisted before the
// stop and delivered by the new process (see deliverPendingRestartNotice). The old process must not
// clear it after a successful restart: the new process may already have consumed it.
async function runStackRestart(
  server: ServerConfig,
  scope: ConversationScope | null,
): Promise<ServerAvailabilityResult> {
  if (isRemoteStackServer(server) && scope) {
    return await remoteServerAvailabilityManager.run(server, "restart", {
      chatId: scope.chatId,
      threadId: scope.threadId,
    });
  }

  if (!scope) {
    return { kind: "success", result: await serverManagementManager.run(server, "restart") };
  }

  await setPendingRestartNotice({
    chatId: scope.chatId,
    threadId: scope.threadId,
    serverName: server.name,
    requestedAt: new Date().toISOString(),
  });
  try {
    const result = await serverManagementManager.run(server, "restart");
    if (!result.success) {
      await clearPendingRestartNotice();
    }
    return { kind: "success", result };
  } catch (error) {
    await clearPendingRestartNotice();
    throw error;
  }
}

export async function deliverPendingRestartNotice(api: Pick<Api, "sendMessage">): Promise<void> {
  const notice = getPendingRestartNotice();
  if (!notice) {
    return;
  }

  try {
    await sendBotText({
      api,
      chatId: notice.chatId,
      text: t("opencode_restart.success", { server: notice.serverName }),
      options: getChatActionThreadOptions(notice.threadId),
    });
    logger.info("[Bot] Delivered restart completion notice", { chatId: notice.chatId });
  } catch (error) {
    logger.error("[Bot] Failed to deliver restart completion notice", error);
  } finally {
    await clearPendingRestartNotice();
  }
}

async function restartServer(ctx: CommandContext<Context>, serverId: string): Promise<void> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const statusMessage = await ctx.reply(`${t("opencode_restart.restarting")}\n${formatServerLabel(server)}`);
  const availability = await runStackRestart(server, getScopeFromContext(ctx));

  if (availability.kind === "unavailable") {
    await ctx.api.editMessageText(
      ctx.chat.id,
      statusMessage.message_id,
      t("server_unavailable.command_blocked", {
        server: server.name,
        alias: getRemoteServerAlias(server),
      }),
    );
    return;
  }

  const { result } = availability;

  if (!result.success) {
    await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, `${t("opencode_restart.error")}\n${formatServerLabel(server)}`);
    return;
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMessage.message_id,
    `${t("opencode_restart.success", { server: server.name })}\n${formatServerLabel(server)}`,
  );
  logger.info("[Bot] OpenCode stack restart requested", { serverId: server.id });
}

export async function opencodeRestartCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    if (isServeMode(ctx)) {
      await restartServe(ctx);
      return;
    }

    const scopeKey = getScopeKeyFromContext(ctx);
    const registry = await loadServerRegistry();
    const serverId = await resolveCurrentServerId(scopeKey, registry);
    const server = registry.getServer(serverId);
    if (requiresServerConfirmation(server, "restart")) {
      await requestServerConfirmation(ctx, {
        server,
        action: "restart",
        onConfirm: async () => {
          await restartServer(ctx, server.id);
        },
      });
      return;
    }

    await restartServer(ctx, server.id);
  } catch (error) {
    logger.error("[Bot] Error in /opencode-restart command:", error);
    await ctx.reply(t("opencode_restart.error"));
  }
}
