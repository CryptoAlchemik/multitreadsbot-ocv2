import { type CommandContext, type Context } from "grammy";
import { t } from "../../i18n/index.js";
import { processManager } from "../../process/manager.js";
import { formatServerLabel } from "../../server/labels.js";
import { serverManagementManager } from "../../server/management.js";
import {
  getRemoteServerAlias,
  isRemoteStackServer,
  remoteServerAvailabilityManager,
} from "../../server/availability.js";
import { loadServerRegistry } from "../../server/registry.js";
import { resolveCurrentServerId } from "../../server/scope.js";
import { logger } from "../../utils/logger.js";
import { getScopeFromContext, getScopeKeyFromContext } from "../scope.js";
import { editBotText } from "../utils/telegram-text.js";

function isServeMode(ctx: CommandContext<Context>): boolean {
  const text = ctx.message?.text ?? "";
  const args = text.split(/\s+/).slice(1);
  return args.includes("serve");
}

async function startServe(ctx: CommandContext<Context>): Promise<void> {
  const statusMessage = await ctx.reply(t("opencode_start.starting"));
  const result = await processManager.start();

  if (!result.success) {
    await editBotText({
      api: ctx.api,
      chatId: ctx.chat.id,
      messageId: statusMessage.message_id,
      text: t("opencode_start.start_error", {
        error: result.error || t("common.unknown_error"),
      }),
    });
    return;
  }

  await editBotText({
    api: ctx.api,
    chatId: ctx.chat.id,
    messageId: statusMessage.message_id,
    text: t("opencode_start.success", {
      pid: String(processManager.getPID() ?? "-"),
      version: t("common.unknown"),
    }),
  });
  logger.info("[Bot] OpenCode serve start requested");
}

export async function opencodeStartCommand(ctx: CommandContext<Context>) {
  try {
    if (isServeMode(ctx)) {
      await startServe(ctx);
      return;
    }

    const scopeKey = getScopeKeyFromContext(ctx);
    const registry = await loadServerRegistry();
    const serverId = await resolveCurrentServerId(scopeKey, registry);
    const server = registry.getServer(serverId);
    const statusMessage = await ctx.reply(`${t("opencode_start.starting")}\n${formatServerLabel(server)}`);
    const scope = getScopeFromContext(ctx);
    const availability = isRemoteStackServer(server) && scope
      ? await remoteServerAvailabilityManager.run(server, "start", {
          chatId: scope.chatId,
          threadId: scope.threadId,
        })
      : { kind: "success" as const, result: await serverManagementManager.run(server, "start") };

    if (availability.kind === "unavailable") {
      await editBotText({
        api: ctx.api,
        chatId: ctx.chat.id,
        messageId: statusMessage.message_id,
        text: t("server_unavailable.command_blocked", {
          server: server.name,
          alias: getRemoteServerAlias(server),
        }),
      });
      return;
    }

    const { result } = availability;

    if (!result.success) {
      await editBotText({
        api: ctx.api,
        chatId: ctx.chat.id,
        messageId: statusMessage.message_id,
        text: `${t("opencode_start.start_error", {
          error: result.error || t("common.unknown_error"),
        })}\n${formatServerLabel(server)}`,
      });
      return;
    }

    await editBotText({
      api: ctx.api,
      chatId: ctx.chat.id,
      messageId: statusMessage.message_id,
      text: `${t("opencode_start.stack_success", { server: server.name })}\n${formatServerLabel(server)}`,
    });

    logger.info("[Bot] OpenCode stack start requested", { serverId: server.id });
  } catch (err) {
    logger.error("[Bot] Error in /opencode-start command:", err);
    await ctx.reply(t("opencode_start.error"));
  }
}
