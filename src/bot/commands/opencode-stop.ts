import { type CommandContext, type Context } from "grammy";
import { t } from "../../i18n/index.js";
import { serverManagementManager } from "../../server/management.js";
import { loadServerRegistry } from "../../server/registry.js";
import { getCurrentServerId } from "../../server/scope.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";
import { requestServerConfirmation } from "../handlers/server-confirmation.js";
import { requiresServerConfirmation } from "../../server/policy.js";

async function stopServer(ctx: CommandContext<Context>, serverId: string): Promise<void> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const statusMessage = await ctx.reply(t("opencode_stop.stopping", { pid: "-" }));
  const result = await serverManagementManager.run(server, "stop");

  if (!result.success) {
    await ctx.api.editMessageText(
      ctx.chat.id,
      statusMessage.message_id,
      t("opencode_stop.stop_error", { error: result.error || t("common.unknown_error") }),
    );
    return;
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMessage.message_id,
    t("opencode_stop.stack_success", { server: server.name }),
  );

  logger.info("[Bot] OpenCode stack stop requested", { serverId: server.id });
}

export async function opencodeStopCommand(ctx: CommandContext<Context>) {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const serverId = getCurrentServerId(scopeKey);
    const registry = await loadServerRegistry();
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
