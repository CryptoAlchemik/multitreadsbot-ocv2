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
import { requestServerConfirmation } from "../handlers/server-confirmation.js";
import { requiresServerConfirmation } from "../../server/policy.js";

function isServeMode(ctx: CommandContext<Context>): boolean {
  const text = ctx.message?.text ?? "";
  const args = text.split(/\s+/).slice(1);
  return args.includes("serve");
}

async function stopServe(ctx: CommandContext<Context>): Promise<void> {
  const statusMessage = await ctx.reply(
    t("opencode_stop.stopping", { pid: String(processManager.getPID() ?? "-") }),
  );
  const result = await processManager.stop();

  if (!result.success) {
    await ctx.api.editMessageText(
      ctx.chat.id,
      statusMessage.message_id,
      t("opencode_stop.stop_error", { error: result.error || t("common.unknown_error") }),
    );
    return;
  }

  await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, t("opencode_stop.success"));
  logger.info("[Bot] OpenCode serve stop requested");
}

async function stopServer(ctx: CommandContext<Context>, serverId: string): Promise<void> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const statusMessage = await ctx.reply(`${t("opencode_stop.stopping", { pid: "-" })}\n${formatServerLabel(server)}`);
  const scope = getScopeFromContext(ctx);
  const availability = isRemoteStackServer(server) && scope
    ? await remoteServerAvailabilityManager.run(server, "stop", {
        chatId: scope.chatId,
        threadId: scope.threadId,
      })
    : { kind: "success" as const, result: await serverManagementManager.run(server, "stop") };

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
    await ctx.api.editMessageText(
      ctx.chat.id,
      statusMessage.message_id,
      `${t("opencode_stop.stop_error", { error: result.error || t("common.unknown_error") })}\n${formatServerLabel(server)}`,
    );
    return;
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMessage.message_id,
    `${t("opencode_stop.stack_success", { server: server.name })}\n${formatServerLabel(server)}`,
  );

  logger.info("[Bot] OpenCode stack stop requested", { serverId: server.id });
}

export async function opencodeStopCommand(ctx: CommandContext<Context>) {
  try {
    if (isServeMode(ctx)) {
      await stopServe(ctx);
      return;
    }

    const scopeKey = getScopeKeyFromContext(ctx);
    const registry = await loadServerRegistry();
    const serverId = await resolveCurrentServerId(scopeKey, registry);
    const server = registry.getServer(serverId);
    if (requiresServerConfirmation(server, "stop")) {
      await requestServerConfirmation(ctx, {
        server,
        action: "stop",
        onConfirm: async () => {
          await stopServer(ctx, server.id);
        },
      });
      return;
    }

    await stopServer(ctx, server.id);
  } catch (err) {
    logger.error("[Bot] Error in /opencode-stop command:", err);
    await ctx.reply(t("opencode_stop.error"));
  }
}
