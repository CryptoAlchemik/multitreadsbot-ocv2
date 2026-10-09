import { InlineKeyboard } from "grammy";
import { t } from "../i18n/index.js";

export const DEVOPS_CALLBACKS = {
  CHECK: "devops:check",
  SYNC: "devops:sync",
  REPORT: "devops:report",
  REFRESH: "devops:refresh",
} as const;

export function buildDevopsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("devops.button.check"), DEVOPS_CALLBACKS.CHECK)
    .text(t("devops.button.sync"), DEVOPS_CALLBACKS.SYNC)
    .row()
    .text(t("devops.button.report"), DEVOPS_CALLBACKS.REPORT)
    .text(t("devops.button.refresh"), DEVOPS_CALLBACKS.REFRESH);
}
