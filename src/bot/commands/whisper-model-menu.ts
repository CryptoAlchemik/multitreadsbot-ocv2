import { InlineKeyboard } from "grammy";
import { t } from "../../i18n/index.js";
import { STT_APPLY_AVAILABLE } from "../../stt/apply.js";
import { canOfferDownload, type ModelState, type ModelStatus } from "../../stt/availability.js";
import { STT_MODEL_IDS, type SttSettings } from "../../stt/model.js";
import {
  buildGooglePrivacyNote,
  buildProviderKeyboard,
} from "./whisper-model-provider-keyboard.js";

export const WHISPER_MODEL_CALLBACK_PREFIX = "wm:";

export const WHISPER_MODEL_CALLBACK = {
  MODEL_PREFIX: "wm:model:",
  PREWARM: "wm:prewarm",
  IDLE: "wm:idle",
  DOWNLOAD_OFFER: "wm:dl",
  DOWNLOAD_CONFIRM: "wm:dl_ok",
  APPLY: "wm:apply",
  APPLY_CONFIRM: "wm:apply_ok",
  CANCEL: "wm:cancel",
} as const;

function formatPrewarm(prewarm: boolean): string {
  return t(prewarm ? "stt.model.state_on" : "stt.model.state_off");
}

export function formatSttSettings(settings: SttSettings): string {
  return t("stt.model.values", {
    model: settings.model,
    prewarm: formatPrewarm(settings.prewarm),
    idle: settings.idleMinutes,
  });
}

interface StateDescription {
  line: string;
  /** Why download or apply is unavailable; absent when the state needs no explanation. */
  explanation?: string;
}

function describeState(state: ModelState): StateDescription {
  switch (state.kind) {
    case "installed":
      return { line: t("stt.model.state.installed") };
    case "downloading":
      return { line: t("stt.model.state.downloading") };
    case "not_installed":
      return {
        line: t(
          state.downloadError === null
            ? "stt.model.state.not_installed"
            : "stt.model.state.download_failed",
        ),
        explanation: state.downloadSupported ? undefined : t("stt.model.explain_no_download"),
      };
    case "unknown":
    case "not_listed":
      return { line: t("stt.model.state.unknown"), explanation: t("stt.model.explain_unknown") };
    case "unavailable":
      return {
        line: t("stt.model.state.unavailable"),
        explanation: t("stt.model.explain_unavailable"),
      };
  }
}

/** Localized reason shown in an alert when download or apply cannot proceed. */
export function describeBlockedState(state: ModelState): string {
  const { line, explanation } = describeState(state);
  return explanation ?? line;
}

export function buildWhisperModelText(
  applied: SttSettings,
  staged: SttSettings,
  view: ModelStatus,
): string {
  const menu = t("stt.model.menu", {
    applied: formatSttSettings(applied),
    staged: formatSttSettings(staged),
  });
  if (staged.provider === "google") {
    return `${menu}\n\n${buildGooglePrivacyNote()}${buildApplyNote()}`;
  }
  const { line, explanation } = describeState(view.state);
  const notes = [line];
  if (explanation) {
    notes.push(explanation);
  }
  notes.push(view.prewarmActive ? t("stt.model.idle_pending_note") : t("stt.model.pending_note"));
  if (!STT_APPLY_AVAILABLE) {
    notes.push(t("stt.model.apply_unavailable"));
  }
  return `${menu}\n\n${notes.join("\n")}`;
}

function buildApplyNote(): string {
  return STT_APPLY_AVAILABLE ? "" : `\n${t("stt.model.apply_unavailable")}`;
}

export function buildWhisperModelKeyboard(staged: SttSettings, view: ModelStatus): InlineKeyboard {
  const keyboard = buildProviderKeyboard(staged);
  if (staged.provider === "google") {
    return keyboard.text(t("stt.model.button.cancel"), WHISPER_MODEL_CALLBACK.CANCEL);
  }
  for (const model of STT_MODEL_IDS) {
    const label = model === staged.model ? `✅ ${model}` : model;
    keyboard.text(label, `${WHISPER_MODEL_CALLBACK.MODEL_PREFIX}${model}`);
  }
  keyboard
    .row()
    .text(
      t(view.prewarmActive ? "stt.model.button.prewarm_active" : "stt.model.button.prewarm", {
        state: formatPrewarm(staged.prewarm),
      }),
      WHISPER_MODEL_CALLBACK.PREWARM,
    )
    .row()
    .text(t("stt.model.button.idle", { minutes: staged.idleMinutes }), WHISPER_MODEL_CALLBACK.IDLE)
    .row();
  if (canOfferDownload(view.state)) {
    const isRetry = view.state.kind === "not_installed" && view.state.downloadError !== null;
    keyboard
      .text(
        t(isRetry ? "stt.model.button.retry_download" : "stt.model.button.download"),
        WHISPER_MODEL_CALLBACK.DOWNLOAD_OFFER,
      )
      .row();
  }
  if (STT_APPLY_AVAILABLE) {
    keyboard.text(t("stt.model.button.apply"), WHISPER_MODEL_CALLBACK.APPLY);
  }
  return keyboard.text(t("stt.model.button.cancel"), WHISPER_MODEL_CALLBACK.CANCEL);
}

export function buildWhisperModelConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("stt.model.button.apply_confirm"), WHISPER_MODEL_CALLBACK.APPLY_CONFIRM)
    .text(t("stt.model.button.cancel"), WHISPER_MODEL_CALLBACK.CANCEL);
}

export function buildWhisperModelDownloadKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("stt.model.button.download_confirm"), WHISPER_MODEL_CALLBACK.DOWNLOAD_CONFIRM)
    .text(t("stt.model.button.cancel"), WHISPER_MODEL_CALLBACK.CANCEL);
}
