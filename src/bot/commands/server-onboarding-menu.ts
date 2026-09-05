import { Context, InlineKeyboard } from "grammy";
import { interactionManager } from "../../interaction/manager.js";
import { getAvailableRestoreComponents, generateRestoreSelection } from "../../server/onboarding/restore-selection.js";
import { getScopeKeyFromContext } from "../scope.js";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { t } from "../../i18n/index.js";
import type { RemoteBotMode } from "../../server/onboarding/types.js";

const TOGGLE_PREFIX = "restore:toggle:";
const TOGGLE_GIT = "restore:toggle-git";
const CONFIRM_CALLBACK = "restore:confirm";
const BOT_MODE_PREFIX = "restore:bot_mode:";

interface ServerOnboardingRunParams {
  readonly ip?: string;
  readonly alias?: string;
  readonly sshKeyPath?: string;
  readonly restoreSelectionPath?: string;
  readonly useGit?: boolean;
  readonly remoteBotMode?: RemoteBotMode;
  readonly remoteBotTokenEnv?: string;
  readonly allowUpdate?: boolean;
}

function buildRestoreMenu(components: string[], selected: Set<string>, useGit: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  let rowCount = 0;

  for (const comp of components) {
    const isSelected = selected.has(comp);
    const text = isSelected ? `✅ ${comp}` : `❌ ${comp}`;
    keyboard.text(text, `${TOGGLE_PREFIX}${comp}`);
    rowCount++;
    if (rowCount % 1 === 0) {
      keyboard.row();
    }
  }

  if (rowCount % 1 !== 0) {
    keyboard.row();
  }

  keyboard.text(useGit ? t("server_onboarding.git_sync_on") : t("server_onboarding.git_sync_off"), TOGGLE_GIT).row();
  keyboard.text(t("server_onboarding.button_confirm_restore"), CONFIRM_CALLBACK);
  return keyboard;
}

export function buildRemoteBotModeMenu(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  keyboard.text(t("server_onboarding.remote_bot_disable"), `${BOT_MODE_PREFIX}disable`).row();
  keyboard.text(t("server_onboarding.remote_bot_new_token"), `${BOT_MODE_PREFIX}new-token`).row();
  return keyboard;
}

export async function sendRestoreSelectionMenu(ctx: Context, scopeKey: string, aliasOrIp: string): Promise<void> {
  const components = await getAvailableRestoreComponents();
  const selected = new Set(components); // default all
  const useGit = false;

  const state = interactionManager.getSnapshot(scopeKey);
  if (!state || state.metadata.flow !== "server_onboarding") {
    return;
  }

  interactionManager.transition(
    {
      metadata: {
        ...state.metadata,
        stage: "restore_selection",
        components,
        selected: Array.from(selected),
        useGit
      }
    },
    scopeKey
  );

  const keyboard = buildRestoreMenu(components, selected, useGit);
  await ctx.reply(t("server_onboarding.ask_restore_selection", { target: aliasOrIp }), { reply_markup: keyboard });
}

export async function handleRestoreSelectionCallback(ctx: Context, runOnboarding: (ctx: Context, params: ServerOnboardingRunParams) => Promise<void>): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith("restore:")) {
    return false;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.metadata.flow !== "server_onboarding" || state.metadata.stage !== "restore_selection") {
    await ctx.answerCallbackQuery({ text: t("server_onboarding.inactive_callback"), show_alert: true });
    return true;
  }

  const components = state.metadata.components as string[];
  const selectedList = state.metadata.selected as string[];
  const selected = new Set(selectedList);
  const useGit = Boolean(state.metadata.useGit);

  if (data === TOGGLE_GIT) {
    interactionManager.transition(
      {
        metadata: {
          ...state.metadata,
          useGit: !useGit
        }
      },
      scopeKey
    );
    const keyboard = buildRestoreMenu(components, selected, !useGit);
    await ctx.editMessageReplyMarkup({ reply_markup: keyboard }).catch(() => {});
    await ctx.answerCallbackQuery();
    return true;
  }

  if (data.startsWith(TOGGLE_PREFIX)) {
    const comp = data.slice(TOGGLE_PREFIX.length);
    if (selected.has(comp)) {
      selected.delete(comp);
    } else {
      selected.add(comp);
    }

    interactionManager.transition(
      {
        metadata: {
          ...state.metadata,
          selected: Array.from(selected)
        }
      },
      scopeKey
    );

    const keyboard = buildRestoreMenu(components, selected, useGit);
    await ctx.editMessageReplyMarkup({ reply_markup: keyboard }).catch(() => {});
    await ctx.answerCallbackQuery();
    return true;
  }

  if (data.startsWith(BOT_MODE_PREFIX)) {
    const mode = data.slice(BOT_MODE_PREFIX.length);
    if (mode !== "disable" && mode !== "new-token") {
      await ctx.answerCallbackQuery({ text: t("callback.processing_error"), show_alert: true });
      return true;
    }
    await ctx.answerCallbackQuery();

    if (mode === "new-token") {
      interactionManager.transition(
        {
          expectedInput: "text",
          metadata: {
            ...state.metadata,
            stage: "remote_bot_token_env",
            remoteBotMode: "new-token",
          },
        },
        scopeKey,
      );
      await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() }).catch(() => {});
      await ctx.reply(t("server_onboarding.ask_remote_bot_token_env"));
      return true;
    }

    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() }).catch(() => {});

    const ip = typeof state.metadata.ip === "string" ? state.metadata.ip : undefined;
    const alias = typeof state.metadata.alias === "string" ? state.metadata.alias : undefined;
    const sshKeyPath = typeof state.metadata.sshKeyPath === "string" ? state.metadata.sshKeyPath : undefined;
    const restoreSelectionPath = typeof state.metadata.restoreSelectionPath === "string" ? state.metadata.restoreSelectionPath : undefined;
    const useGit = Boolean(state.metadata.useGit);
    const allowUpdate = Boolean(state.metadata.allowUpdate);

    interactionManager.clear("server_onboarding_completed", scopeKey);
    await runOnboarding(ctx, {
      ip,
      alias,
      sshKeyPath,
      restoreSelectionPath,
      useGit,
      remoteBotMode: mode,
      allowUpdate,
    });
    return true;
  }

  if (data === CONFIRM_CALLBACK) {
    if (selected.size === 0) {
      await ctx.answerCallbackQuery({ text: t("server_onboarding.select_at_least_one"), show_alert: true });
      return true;
    }

    await ctx.answerCallbackQuery();

    const selectedText = Array.from(selected).map(comp => `• ${comp}`).join("\n");
    const targetVal = state.metadata.alias ?? state.metadata.ip ?? "server";
    const summaryText = `${t("server_onboarding.ask_restore_selection", { target: String(targetVal) })}\n\n${selectedText}\n\n${useGit ? t("server_onboarding.git_sync_on") : t("server_onboarding.git_sync_off")}`;
    await ctx.editMessageText(summaryText).catch(() => {});

    // Generate selection file
    const selectionJson = await generateRestoreSelection(Array.from(selected));
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "restore-selection-"));
    const filePath = path.join(dir, "restore-selection.json");
    await fs.writeFile(filePath, selectionJson, "utf-8");

    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: {
          ...state.metadata,
          stage: "remote_bot_mode",
          restoreSelectionPath: filePath,
        },
      },
      scopeKey,
    );

    await ctx.reply(t("server_onboarding.ask_remote_bot_mode"), {
      reply_markup: buildRemoteBotModeMenu(),
    });

    return true;
  }

  return false;
}
