import { InlineKeyboard } from "grammy";

export const DEVOPS_CALLBACKS = {
  CHECK: "devops:check",
  SYNC: "devops:sync",
  REPORT: "devops:report",
  REFRESH: "devops:refresh",
} as const;

export function buildDevopsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("🔍 Check Watchdog", DEVOPS_CALLBACKS.CHECK)
    .text("🔄 Sync Tasks", DEVOPS_CALLBACKS.SYNC)
    .row()
    .text("📊 View Report", DEVOPS_CALLBACKS.REPORT)
    .text("♻️ Refresh Dashboard", DEVOPS_CALLBACKS.REFRESH);
}
