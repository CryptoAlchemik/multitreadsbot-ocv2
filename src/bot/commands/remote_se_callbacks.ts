import { InlineKeyboard, type Context } from "grammy";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { t } from "../../i18n/index.js";
import { getTopicSessionBindings, setTopicSessionBinding } from "../../settings/manager.js";
import { getScopeKeyFromContext } from "../scope.js";
import { getTopicBinding } from "../../topic/manager.js";
import { validateRemoteSePermissions } from "./remote_se_permissions.js";
import {
  createRemoteSession,
  deleteRemoteSessionBinding,
  type RemoteSeApprovalMode,
} from "./remote_se_session.js";
import { getRemoteSelectableCommandNames } from "./definitions.js";
import {
  INTERACTION_STAGE,
  REMOTE_SE_COMMAND_CALLBACK_PREFIX,
  REMOTE_SE_COMMANDS_DONE_CALLBACK,
  buildApprovalModeKeyboard,
  buildCommandsKeyboard,
  buildPermissionsKeyboard,
  buildSessionsKeyboard,
  getPermissionsPrompt,
  startRemoteSeWizard,
  toggleRemoteCommand,
} from "./remote_se_wizard.js";

type RemoteSeDeps = {
  readonly ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
};

function parseApprovalMode(value: string): RemoteSeApprovalMode | null {
  return value === "admin" || value === "local" ? value : null;
}

// Callback data layout: remote_se:<action>:<chatId>:<threadId>[:...]
function parseBindingTarget(data: string): { chatId: number; threadId: number } | null {
  const parts = data.split(":");
  const chatId = Number(parts[2]);
  const threadId = Number(parts[3]);
  return Number.isInteger(chatId) && Number.isInteger(threadId) ? { chatId, threadId } : null;
}

function getRemoteBindings() {
  return Object.values(getTopicSessionBindings()).filter((binding) => binding.isRemote);
}

function readSelectedCommands(metadata: Record<string, unknown>): string[] {
  return Array.isArray(metadata.allowedCommands) ? (metadata.allowedCommands as string[]) : [];
}

function buildDetailsKeyboard(chatId: number, threadId: number): InlineKeyboard {
  const suffix = `${chatId}:${threadId}`;
  return new InlineKeyboard()
    .text(t("remote_se.button.edit_users"), `remote_se:users:${suffix}`)
    .row()
    .text(t("remote_se.button.edit_commands"), `remote_se:commands:${suffix}`)
    .row()
    .text(t("remote_se.button.edit_mode"), `remote_se:mode_menu:${suffix}`)
    .row()
    .text(t("remote_se.button.delete"), `remote_se:delete:${suffix}`)
    .row()
    .text(t("remote_se.button.back"), "remote_se:action:list");
}

export async function handleRemoteSeCallback(ctx: Context, deps: RemoteSeDeps): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith("remote_se:")) {
    return false;
  }
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  if (data === "remote_se:action:cancel") {
    interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(t("inline.cancelled_callback"));
    return true;
  }
  if (data === "remote_se:permissions:retry") {
    const targetChatId = state?.metadata.targetChatId;
    if (typeof targetChatId !== "number") {
      return false;
    }
    await ctx.answerCallbackQuery();
    const permissions = await validateRemoteSePermissions(ctx.api, targetChatId);
    if (permissions.kind !== "valid") {
      await ctx.editMessageText(getPermissionsPrompt(permissions), {
        reply_markup: buildPermissionsKeyboard(),
      });
      return true;
    }
    interactionManager.transition(
      {
        expectedInput: "text",
        metadata: { ...state?.metadata, stage: INTERACTION_STAGE.ALLOWED_USERS },
      },
      scopeKey,
    );
    await ctx.editMessageText(t("remote_se.prompt_users"));
    return true;
  }
  if (
    data.startsWith(REMOTE_SE_COMMAND_CALLBACK_PREFIX) &&
    state?.metadata.stage === INTERACTION_STAGE.ALLOWED_COMMANDS
  ) {
    const command = data.slice(REMOTE_SE_COMMAND_CALLBACK_PREFIX.length);
    const selected = toggleRemoteCommand(readSelectedCommands(state.metadata), command);
    interactionManager.transition(
      { expectedInput: "callback", metadata: { ...state.metadata, allowedCommands: selected } },
      scopeKey,
    );
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: buildCommandsKeyboard(selected) });
    return true;
  }
  if (
    data === REMOTE_SE_COMMANDS_DONE_CALLBACK &&
    state?.metadata.stage === INTERACTION_STAGE.ALLOWED_COMMANDS
  ) {
    const editChatId = state.metadata.editChatId;
    const editThreadId = state.metadata.editThreadId;
    if (typeof editChatId === "number" && typeof editThreadId === "number") {
      const binding = getTopicBinding(editChatId, editThreadId);
      if (!binding) {
        return false;
      }
      await ctx.answerCallbackQuery();
      setTopicSessionBinding(`${editChatId}:${editThreadId}`, {
        ...binding,
        allowedCommands: readSelectedCommands(state.metadata),
      });
      interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
      await ctx.editMessageText(t("remote_se.commands_updated"));
      return true;
    }
    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: { ...state.metadata, stage: INTERACTION_STAGE.APPROVAL_MODE },
      },
      scopeKey,
    );
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(t("remote_se.prompt_mode"), {
      reply_markup: buildApprovalModeKeyboard(),
    });
    return true;
  }
  if (data === "remote_se:action:new") {
    const projectId = state?.metadata.projectId;
    const projectWorktree = state?.metadata.projectWorktree;
    if (typeof projectId !== "string" || typeof projectWorktree !== "string") {
      return false;
    }
    await ctx.answerCallbackQuery();
    await startRemoteSeWizard(
      ctx,
      projectId,
      projectWorktree,
      typeof state?.metadata.originThreadId === "number" ? state.metadata.originThreadId : null,
    );
    return true;
  }
  if (data === "remote_se:action:list" && state) {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(t("remote_se.menu_title"), {
      reply_markup: buildSessionsKeyboard(getRemoteBindings()),
    });
    return true;
  }
  if (data.startsWith("remote_se:edit:") && state) {
    const target = parseBindingTarget(data);
    const binding = target && getTopicBinding(target.chatId, target.threadId);
    if (!target || !binding) {
      return false;
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      t("remote_se.details", {
        chatId: binding.chatId,
        threadId: binding.threadId,
        topicName: binding.topicName ?? "-",
        users: binding.allowedUserIds?.join(", ") || "-",
        mode: binding.approvalMode ?? "-",
      }),
      { reply_markup: buildDetailsKeyboard(binding.chatId, binding.threadId) },
    );
    return true;
  }
  if (data.startsWith("remote_se:commands:") && state) {
    const target = parseBindingTarget(data);
    const binding = target && getTopicBinding(target.chatId, target.threadId);
    if (!target || !binding) {
      return false;
    }
    const { chatId, threadId } = target;
    const selected = binding.allowedCommands ?? getRemoteSelectableCommandNames();
    await ctx.answerCallbackQuery();
    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: {
          ...state.metadata,
          stage: INTERACTION_STAGE.ALLOWED_COMMANDS,
          editChatId: chatId,
          editThreadId: threadId,
          allowedCommands: selected,
        },
      },
      scopeKey,
    );
    await ctx.editMessageText(t("remote_se.prompt_commands_edit"), {
      reply_markup: buildCommandsKeyboard(selected),
    });
    return true;
  }
  if (data.startsWith("remote_se:mode_menu:") && state) {
    const target = parseBindingTarget(data);
    if (!target) {
      return false;
    }
    await ctx.answerCallbackQuery();
    const suffix = `${target.chatId}:${target.threadId}`;
    await ctx.editMessageText(t("remote_se.prompt_mode"), {
      reply_markup: new InlineKeyboard()
        .text(t("remote_se.mode_admin"), `remote_se:save_mode:${suffix}:admin`)
        .row()
        .text(t("remote_se.mode_local"), `remote_se:save_mode:${suffix}:local`)
        .row()
        .text(t("remote_se.button.back"), `remote_se:edit:${suffix}`),
    });
    return true;
  }
  if (data.startsWith("remote_se:save_mode:") && state) {
    const target = parseBindingTarget(data);
    const approvalMode = parseApprovalMode(data.split(":")[4] ?? "");
    const binding = target && getTopicBinding(target.chatId, target.threadId);
    if (!target || !binding || approvalMode === null) {
      return false;
    }
    await ctx.answerCallbackQuery();
    setTopicSessionBinding(`${target.chatId}:${target.threadId}`, { ...binding, approvalMode });
    interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
    await ctx.editMessageText(t("remote_se.mode_updated"));
    return true;
  }
  if (data.startsWith("remote_se:delete:") && state) {
    const target = parseBindingTarget(data);
    if (!target) {
      return false;
    }
    await ctx.answerCallbackQuery();
    deleteRemoteSessionBinding(target.chatId, target.threadId);
    interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
    await ctx.editMessageText(t("remote_se.deleted"));
    return true;
  }
  if (data.startsWith("remote_se:users:") && state) {
    const target = parseBindingTarget(data);
    const binding = target && getTopicBinding(target.chatId, target.threadId);
    if (!target || !binding) {
      return false;
    }
    const { chatId, threadId } = target;
    await ctx.answerCallbackQuery();
    interactionManager.transition(
      {
        expectedInput: "text",
        metadata: {
          ...state.metadata,
          stage: INTERACTION_STAGE.EDIT_USERS,
          editChatId: chatId,
          editThreadId: threadId,
        },
      },
      scopeKey,
    );
    await ctx.reply(t("remote_se.selected_topic_details", { chatId, threadId }));
    await ctx.reply(t("remote_se.prompt_users"));
    return true;
  }
  if (!data.startsWith("remote_se:mode:") || !state) {
    return false;
  }
  const approvalMode = parseApprovalMode(data.slice("remote_se:mode:".length));
  if (approvalMode === null) {
    return false;
  }
  return createRemoteSession(ctx, state, {
    scopeKey,
    approvalMode,
    ensureEventSubscription: deps.ensureEventSubscription,
  });
}
