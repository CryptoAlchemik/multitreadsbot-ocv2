import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { getRuntimePaths } from "../../runtime/paths.js";
import { clearServerUnavailable } from "../../settings/manager.js";
import { disableServerBySshAlias } from "../../server/onboarding/registry-writer.js";

function getCommandArgument(ctx: CommandContext<Context>): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}

export async function serverDeleteCommand(ctx: CommandContext<Context>): Promise<void> {
  const alias = getCommandArgument(ctx);
  if (!alias) {
    await ctx.reply(t("server_delete.usage"));
    return;
  }

  try {
    const server = await disableServerBySshAlias({
      filePath: getRuntimePaths().serversFilePath,
      alias,
    });
    clearServerUnavailable(server.id);
    await ctx.reply(t("server_delete.success", { name: server.name, alias }));
  } catch (error) {
    await ctx.reply(
      t("server_delete.error", {
        alias,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
