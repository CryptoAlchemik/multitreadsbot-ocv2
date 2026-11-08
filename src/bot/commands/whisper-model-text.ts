import type { Context } from "grammy";
import { t } from "../../i18n/index.js";
import { interactionManager } from "../../interaction/manager.js";
import { getSttSettings } from "../../settings/manager.js";
import { parseSttIdleMinutes } from "../../stt/model.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";
import { readMenuState, saveMenu } from "./whisper-model-state.js";
import { buildWhisperModelKeyboard, buildWhisperModelText } from "./whisper-model-menu.js";

const NUMERIC_TEXT_PATTERN = /^\s*[-+]?\d+(\.\d+)?\s*$/;

/** Consumes the idle minutes text while the menu waits for it. Returns true when consumed. */
export async function handleWhisperModelTextInput(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const menu = readMenuState(scopeKey);
  if (!menu || interactionManager.getSnapshot(scopeKey)?.expectedInput !== "mixed") {
    return false;
  }

  if (ctx.from?.id !== menu.userId) {
    return false;
  }

  const text = ctx.message?.text ?? "";
  const idleMinutes = parseSttIdleMinutes(text);
  if (idleMinutes === null) {
    if (!NUMERIC_TEXT_PATTERN.test(text)) {
      return false;
    }
    await ctx.reply(t("stt.model.idle_invalid"));
    return true;
  }

  const staged = { ...menu.staged, idleMinutes };
  saveMenu(scopeKey, { ...menu, staged }, "callback");
  if (ctx.chat) {
    await ctx.api
      .editMessageText(
        ctx.chat.id,
        menu.menuMessageId,
        buildWhisperModelText(getSttSettings(), staged, menu.view),
        { reply_markup: buildWhisperModelKeyboard(staged, menu.view) },
      )
      .catch((err: unknown) => {
        logger.warn("[WhisperModel] Could not refresh the menu after idle input", err);
      });
  }
  return true;
}
