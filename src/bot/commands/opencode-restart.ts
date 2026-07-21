import { type CommandContext, type Context } from "grammy";
import { t } from "../../i18n/index.js";
import { serverManagementManager } from "../../server/management.js";
import { requiresServerConfirmation } from "../../server/policy.js";
import { loadServerRegistry } from "../../server/registry.js";
import { getCurrentServerId } from "../../server/scope.js";
import { logger } from "../../utils/logger.js";
import { requestServerConfirmation } from "../handlers/server-confirmation.js";
import { getScopeKeyFromContext } from "../scope.js";

async function restartServer(ctx: CommandContext<Context>, serverId: string): Promise<void> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const statusMessage = await ctx.reply(t("opencode_restart.restarting"));
  const result = await serverManagementManager.run(server, "restart");

  if (!result.success) {
    await ctx.api.editMessageText(ctx.chat.id, statusMessage.message_id, t("opencode_restart.error"));
    return;
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMessage.message_id,
    t("opencode_restart.success", { server: server.name }),
  );
  logger.info("[Bot] OpenCode stack restart requested", { serverId: server.id });
}

export async function opencodeRestartCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const serverId = getCurrentServerId(scopeKey);
    const registry = await loadServerRegistry();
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
