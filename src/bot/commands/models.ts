import { CommandContext, Context } from "grammy";
import { getClientForScope } from "../../server/client-scope.js";
import { groupModelsByProvider, listModels } from "../../opencode/models.js";
import { getScopeKeyFromContext } from "../scope.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

export async function modelsCommand(ctx: CommandContext<Context>) {
  try {
    const { client } = await getClientForScope(getScopeKeyFromContext(ctx));
    const providers = groupModelsByProvider(await listModels(client));

    if (providers.size === 0) {
      await ctx.reply(t("legacy.models.empty"));
      return;
    }

    let message = t("legacy.models.header");

    for (const [providerID, models] of providers) {
      message += `🔹 ${providerID}\n`;

      if (models.length === 0) {
        message += t("legacy.models.no_provider_models");
      } else {
        for (const model of models) {
          message += `  - ${model.modelID}\n`;
        }
      }
      message += "\n";
    }

    message += t("legacy.models.env_hint");
    message += "OPENCODE_MODEL_PROVIDER=<provider.id>\nOPENCODE_MODEL_ID=<model.id>";

    await ctx.reply(message);
  } catch (error) {
    logger.error("[ModelsCommand] Error listing models:", error);
    await ctx.reply(t("legacy.models.error"));
  }
}
