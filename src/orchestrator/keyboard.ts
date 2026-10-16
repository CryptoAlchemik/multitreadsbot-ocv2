import { InlineKeyboard } from "grammy";
import { t } from "../i18n/index.js";

export const ORCHESTRATOR_CALLBACK_PREFIX = "orchestrator:";

export const ORCHESTRATOR_CALLBACKS = {
  TICK: "orchestrator:tick",
  MODE: "orchestrator:mode",
  QUOTAS: "orchestrator:quotas",
} as const;

export function buildOrchestratorKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("orchestrator.button.tick"), ORCHESTRATOR_CALLBACKS.TICK)
    .text(t("orchestrator.button.mode"), ORCHESTRATOR_CALLBACKS.MODE)
    .row()
    .text(t("orchestrator.button.quotas"), ORCHESTRATOR_CALLBACKS.QUOTAS);
}
