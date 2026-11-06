import { InlineKeyboard } from "grammy";
import { t } from "../i18n/index.js";

export const DEVOPS_CALLBACKS = {
  CHECK: "devops:check",
  STATUS: "devops:status",
  DISCOVER: "devops:discover",
  TASKS: "devops:tasks",
  SYNC: "devops:sync",
  SYNC_LIVE: "devops:sync_live",
  REPORT: "devops:report",
  GUIDE: "devops:guide",
  REFRESH: "devops:refresh",
} as const;

export const TRIAGE_CALLBACK_PREFIX = "devops:triage:";

export function buildDevopsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("devops.button.check"), DEVOPS_CALLBACKS.CHECK)
    .text(t("devops.button.status"), DEVOPS_CALLBACKS.STATUS)
    .row()
    .text(t("devops.button.discover"), DEVOPS_CALLBACKS.DISCOVER)
    .text(t("devops.button.tasks"), DEVOPS_CALLBACKS.TASKS)
    .row()
    .text(t("devops.button.sync"), DEVOPS_CALLBACKS.SYNC)
    .text(t("devops.button.report"), DEVOPS_CALLBACKS.REPORT)
    .row()
    .text(t("devops.button.guide"), DEVOPS_CALLBACKS.GUIDE)
    .text(t("devops.button.refresh"), DEVOPS_CALLBACKS.REFRESH);
}

/** Shown under a sync preview: the only path from the bot to a live GitHub sync. */
export function buildDevopsSyncConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text(t("devops.button.sync_live"), DEVOPS_CALLBACKS.SYNC_LIVE);
}
