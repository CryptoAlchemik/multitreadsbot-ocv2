import type { Context } from "grammy";
import { t } from "../i18n/index.js";
import { muteServerAvailabilityNotifications } from "../settings/manager.js";

const MUTE_CALLBACK_PREFIX = "server-monitor:mute:";

export async function handleServerMonitorMuteCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(MUTE_CALLBACK_PREFIX)) {
    return false;
  }

  const serverId = data.slice(MUTE_CALLBACK_PREFIX.length);
  if (!serverId || !muteServerAvailabilityNotifications(serverId)) {
    await ctx.answerCallbackQuery({ text: t("server_monitor.inactive_callback"), show_alert: true });
    return true;
  }

  await ctx.answerCallbackQuery({ text: t("server_monitor.muted_callback") });
  return true;
}
