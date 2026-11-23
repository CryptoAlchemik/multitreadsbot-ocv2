import { InlineKeyboard, type Api, type RawApi } from "grammy";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { sendBotText } from "../bot/utils/telegram-text.js";
import { getThreadSendOptions } from "../bot/scope.js";
import type { ServerHealthNotification } from "./types.js";

type SendTextFn = typeof sendBotText;

export interface ServerMonitorNotifierDeps {
  readonly api: Pick<Api<RawApi>, "sendMessage">;
  readonly sendText?: SendTextFn;
  readonly resolvePrimaryChatId: () => number | null;
}

export function formatServerHealthNotificationMessage(
  notification: ServerHealthNotification,
): string {
  const { kind, server, failover } = notification;

  const titleKey =
    kind === "down" ? "server_monitor.down_title" : "server_monitor.up_title";
  const title = t(titleKey, { server: server.name });
  const urlLine = t("server_monitor.url", { url: server.api.url });
  const transition =
    kind === "down"
      ? t("server_monitor.transition", { from: "UP", to: "DOWN" })
      : t("server_monitor.transition", { from: "DOWN", to: "UP" });

  const lines = [title, urlLine, transition];

  if (failover) {
    lines.push("");
    lines.push(t("server_monitor.failover_header"));
    if (failover.output.trim().length > 0) {
      lines.push(failover.output.trim());
    } else if (!failover.success) {
      lines.push(t("server_monitor.failover_failed"));
    }
  }

  return lines.join("\n");
}

export async function notifyServerHealthTransition(
  notification: ServerHealthNotification,
  deps: ServerMonitorNotifierDeps,
): Promise<void> {
  const primaryChatId = deps.resolvePrimaryChatId();
  if (primaryChatId === null) {
    logger.warn(
      `[ServerMonitor] Cannot deliver health notification for ${notification.server.id}: primary chat not resolved`,
    );
    return;
  }

  const text = formatServerHealthNotificationMessage(notification);
  const sendFn = deps.sendText ?? sendBotText;
  const options =
    notification.kind === "down" && !notification.reminder
      ? {
          ...getThreadSendOptions(null),
          reply_markup: new InlineKeyboard().text(
            t("server_monitor.mute_button"),
            `server-monitor:mute:${notification.server.id}`,
          ),
        }
      : getThreadSendOptions(null);

  await sendFn({
    api: deps.api,
    chatId: primaryChatId,
    text,
    options,
    format: "raw",
  });
}
