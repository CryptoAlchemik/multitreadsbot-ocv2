import { InlineKeyboard } from "grammy";
import { t } from "../i18n/index.js";

export const QUOTAS_CALLBACK_PREFIX = "quotas:";
export const QUOTAS_REFRESH_PREFIX = `${QUOTAS_CALLBACK_PREFIX}refresh:`;
export const QUOTAS_WINDOWS = ["today", "1h", "24h", "7d"] as const;

/** Window buttons (`quotas:<window>`) and refresh (`quotas:refresh:<window>`) for the active window. */
export function buildQuotasKeyboard(activeWindow: string): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const window of QUOTAS_WINDOWS) {
    keyboard.text(t("quotas.button.window", { window }), `${QUOTAS_CALLBACK_PREFIX}${window}`);
  }
  return keyboard.row().text(t("quotas.button.refresh"), `${QUOTAS_REFRESH_PREFIX}${activeWindow}`);
}
