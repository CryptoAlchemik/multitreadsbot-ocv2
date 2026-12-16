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
import { parseWindow, readUsage, startOfToday } from "../../quotas/usage.js";
import type {
  CliproxySection,
  ProviderQuotasSection,
  UsageReport,
} from "../../quotas/types.js";
import { getQuotaProfile, type QuotaProfileName } from "../../quotas/model-profiles.js";
import { getEffectiveQuotaRoutingStatus, getQuotaRoutingState, selectQuotaProfile } from "../../settings/manager.js";

const DEFAULT_WINDOW_LABEL = "today";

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
  const now = Date.now();
  let sinceMs: number;
  if (windowLabel === "today") {
    const rawTimezone = process.env.TIMEZONE?.trim();
    let timezone = config.timezone;
    if (!rawTimezone) {
      logger.warn("[QuotasCommand] TIMEZONE is missing; using UTC for today's quota window");
      timezone = "UTC";
    } else {
      try {
        new Intl.DateTimeFormat("en", { timeZone: rawTimezone });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        logger.warn("[QuotasCommand] TIMEZONE is invalid; using UTC for today's quota window");
        timezone = "UTC";
      }
    }
    sinceMs = startOfToday(now, timezone);
  } else {
    sinceMs = now - parseWindow(windowLabel);
  }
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
  if (!trimmed || trimmed === "today") return DEFAULT_WINDOW_LABEL;
  return trimmed;
}

const PROFILE_CHOICES = ["claude-primary", "balanced", "economy"] as const satisfies readonly QuotaProfileName[];

function parseProfileChoice(value: string): QuotaProfileName | undefined {
  switch (value) {
    case "1": return PROFILE_CHOICES[0];
    case "2": return PROFILE_CHOICES[1];
    case "3": return PROFILE_CHOICES[2];
    default: return undefined;
  }
}

function renderRoutingStatus(): string {
  const status = getEffectiveQuotaRoutingStatus();
  const state = getQuotaRoutingState();
  const selected = getQuotaProfile(status.configuredProfile);
  const model = (tier: "S" | "M" | "L"): string => {
    const ref = status.modelByTier[tier];
    return `${ref.providerID}/${ref.modelID}`;
  };
  const resets = Object.entries(status.resetAt).map(([window, at]) => `${window}: ${new Date(at).toISOString()}`).join(", ") || "none";
  const confirmed = state.protection?.confirmedAt
    ? new Date(state.protection.confirmedAt).toISOString()
    : "not confirmed";
  return `\n\nProfile: configured ${status.configuredProfile}; effective ${status.effectiveProfile}${status.protected ? " (quota protection active)" : ""}\nS: ${model("S")} · M: ${model("M")} · L: ${model("L")}\nSelected: ${selected.name} (${selected.tiers.S.modelID}, ${selected.tiers.M.modelID}, ${selected.tiers.L.modelID})\nReset: ${resets}; recovery confirmed: ${confirmed}`;
}

export async function handleQuotasCommand(ctx: CommandContext<Context>): Promise<void> {
  const argument = (typeof ctx.match === "string" ? ctx.match : "").trim().toLowerCase();
  const selection = parseProfileChoice(argument);
  let windowArg = argument;
  if (selection) {
    if (!ctx.from || !config.telegram.allowedUserIds.includes(ctx.from.id)) {
      await ctx.reply("Only an authorized operator can change the global model profile.");
      return;
    }
    try {
      await selectQuotaProfile(selection);
    } catch (err) {
      logger.error("[QuotasCommand] Error selecting model profile:", err);
      await ctx.reply(t("quotas.failed"));
      return;
    }
    windowArg = "";
  }
  const windowLabel = normalizeWindowArg(windowArg);
  try {
    if (windowLabel !== "today") parseWindow(windowLabel);
  } catch {
    await ctx.reply(t("quotas.invalid_window"));
    return;
  }
  try {
    const { html, keyboardWindow } = await buildReport(windowLabel);
    await ctx.reply(`${html}${renderRoutingStatus()}`, {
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
    if (windowLabel !== "today") parseWindow(windowLabel);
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
