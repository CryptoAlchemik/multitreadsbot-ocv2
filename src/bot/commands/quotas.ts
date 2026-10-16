import type { CommandContext, Context } from "grammy";
import { config } from "../../config.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { CliproxyManagementClient, loadCliproxySection } from "../../quotas/cliproxy.js";
import { loadProviderQuotas } from "../../quotas/provider-quotas.js";
import { renderQuotasReport } from "../../quotas/formatter.js";
import {
  QUOTAS_CALLBACK_PREFIX,
  QUOTAS_REFRESH_PREFIX,
  buildQuotasKeyboard,
} from "../../quotas/keyboard.js";
import { parseWindow, readUsage } from "../../quotas/usage.js";
import type {
  CliproxySection,
  ProviderQuotasSection,
  UsageReport,
} from "../../quotas/types.js";

const DEFAULT_WINDOW_LABEL = "24h";

let cliproxyClient: CliproxyManagementClient | null = null;
let cliproxyClientKey = "";

/** Reuses one client so its 60s response cache survives repeated button presses. */
export function getCliproxyClient(): CliproxyManagementClient | null {
  const { cliproxyManagementUrl, cliproxyManagementKey } = config.quotas;
  if (!cliproxyManagementKey) {
    return null;
  }
  const signature = `${cliproxyManagementUrl}\n${cliproxyManagementKey}`;
  if (!cliproxyClient || cliproxyClientKey !== signature) {
    cliproxyClient = new CliproxyManagementClient(cliproxyManagementUrl, cliproxyManagementKey);
    cliproxyClientKey = signature;
  }
  return cliproxyClient;
}

async function buildReport(windowLabel: string): Promise<{ html: string; keyboardWindow: string }> {
  const sinceMs = Date.now() - parseWindow(windowLabel);
  const report: UsageReport = readUsage(config.quotas.opencodeDbPath, sinceMs);
  const client = getCliproxyClient();
  const cliproxy: CliproxySection = await loadCliproxySection(client);
  const providerQuotas: ProviderQuotasSection = await loadProviderQuotas(client);
  return {
    html: renderQuotasReport(report, windowLabel, cliproxy, providerQuotas),
    keyboardWindow: windowLabel,
  };
}

function normalizeWindowArg(arg: string | undefined): string {
  const trimmed = arg?.trim().toLowerCase() ?? "";
  return trimmed || DEFAULT_WINDOW_LABEL;
}

export async function handleQuotasCommand(ctx: CommandContext<Context>): Promise<void> {
  const windowLabel = normalizeWindowArg(typeof ctx.match === "string" ? ctx.match : "");
  try {
    parseWindow(windowLabel);
  } catch {
    await ctx.reply(t("quotas.invalid_window"));
    return;
  }
  try {
    const { html, keyboardWindow } = await buildReport(windowLabel);
    await ctx.reply(html, {
      parse_mode: "HTML",
      reply_markup: buildQuotasKeyboard(keyboardWindow),
    });
  } catch (err) {
    logger.error("[QuotasCommand] Error building quotas report:", err);
    await ctx.reply(t("quotas.failed"));
  }
}

/** Handles `quotas:<window>` and `quotas:refresh:<window>` by editing the message in place. */
export async function handleQuotasCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith(QUOTAS_CALLBACK_PREFIX)) {
    return false;
  }

  try {
    await ctx.answerCallbackQuery();
  } catch (err) {
    logger.debug("[QuotasCallback] answerCallbackQuery failed:", err);
  }

  const windowLabel = normalizeWindowArg(
    data.startsWith(QUOTAS_REFRESH_PREFIX)
      ? data.slice(QUOTAS_REFRESH_PREFIX.length)
      : data.slice(QUOTAS_CALLBACK_PREFIX.length),
  );
  try {
    parseWindow(windowLabel);
  } catch {
    logger.debug(`[QuotasCallback] Ignoring invalid window in callback: ${data}`);
    return true;
  }

  try {
    const { html, keyboardWindow } = await buildReport(windowLabel);
    await ctx.editMessageText(html, {
      parse_mode: "HTML",
      reply_markup: buildQuotasKeyboard(keyboardWindow),
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("message is not modified")) {
      logger.debug("[QuotasCallback] Report unchanged, nothing to edit");
      return true;
    }
    logger.error("[QuotasCallback] Error refreshing quotas report:", err);
    await ctx.reply(t("quotas.failed"));
  }
  return true;
}
