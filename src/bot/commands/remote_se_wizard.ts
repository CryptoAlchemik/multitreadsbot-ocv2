import type { CommandContext, Context } from "grammy";
import { InlineKeyboard } from "grammy";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { t } from "../../i18n/index.js";
import {
  getCurrentProject,
  getTopicSessionBinding,
  getTopicSessionBindings,
  setGroupAllowedUserIds,
  setTopicSessionBinding,
  type TopicSessionBinding,
} from "../../settings/manager.js";
import { getTopicBinding } from "../../topic/manager.js";
import {
  SCOPE_CONTEXT,
  getScopeFromContext,
  getScopeKeyFromContext,
  resolveAdminRemoteOriginContext,
} from "../scope.js";
import {
  validateRemoteSePermissions,
  type RemoteSePermissionsValidationResult,
} from "./remote_se_permissions.js";
import { getRemoteSelectableCommandNames } from "./definitions.js";

export const INTERACTION_STAGE = {
  CHAT_ID: "remote_se:chat_id",
  PERMISSIONS: "remote_se:permissions",
  ALLOWED_USERS: "remote_se:allowed_users",
  ALLOWED_COMMANDS: "remote_se:allowed_commands",
  APPROVAL_MODE: "remote_se:approval_mode",
  EDIT_USERS: "remote_se:edit_users",
} as const;

export const REMOTE_SE_COMMAND_CALLBACK_PREFIX = "remote_se:cmd:";
export const REMOTE_SE_COMMANDS_DONE_CALLBACK = "remote_se:cmd_done";

export function toggleRemoteCommand(selected: readonly string[], command: string): string[] {
  return selected.includes(command)
    ? selected.filter((item) => item !== command)
    : [...selected, command];
}

export function buildCommandsKeyboard(selected: readonly string[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  getRemoteSelectableCommandNames().forEach((command, index) => {
    const mark = selected.includes(command) ? "✅" : "⬜";
    keyboard.text(`${mark} /${command}`, `${REMOTE_SE_COMMAND_CALLBACK_PREFIX}${command}`);
    if (index % 2 === 1) {
      keyboard.row();
    }
  });
  if (getRemoteSelectableCommandNames().length % 2 === 1) {
    keyboard.row();
  }
  return keyboard.text(t("remote_se.button.commands_done"), REMOTE_SE_COMMANDS_DONE_CALLBACK);
}

export function buildApprovalModeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("remote_se.mode_admin"), "remote_se:mode:admin")
    .row()
    .text(t("remote_se.mode_local"), "remote_se:mode:local");
}

export function buildPermissionsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("remote_se.button.retry"), "remote_se:permissions:retry")
    .row()
    .text(t("inline.button.cancel"), "remote_se:action:cancel");
}

export function getPermissionsPrompt(result: RemoteSePermissionsValidationResult): string {
  switch (result.kind) {
    case "inaccessible":
      return t("remote_se.bot_not_in_chat");
    case "chat_not_found":
      return t("remote_se.chat_not_found");
    case "not_forum":
      return t("remote_se.not_forum");
    case "not_admin":
      return t("remote_se.not_admin");
    case "missing_manage_topics":
      return t("remote_se.missing_manage_topics");
    case "valid":
      return t("remote_se.prompt_users");
  }
}

export function buildSessionsKeyboard(bindings: readonly TopicSessionBinding[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const binding of bindings) {
    const title = binding.topicName ?? binding.sessionId;
    keyboard
      .text(
        t("remote_se.button.edit", { title }),
        `remote_se:edit:${binding.chatId}:${binding.threadId}`,
      )
      .row();
  }
  return keyboard
    .text(t("remote_se.button.create"), "remote_se:action:new")
    .row()
    .text(t("inline.button.cancel"), "remote_se:action:cancel");
}

export async function startRemoteSeWizard(
  ctx: Context,
  projectId: string,
  projectWorktree: string,
  originThreadId: number | null,
): Promise<void> {
  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "text",
      metadata: {
        stage: INTERACTION_STAGE.CHAT_ID,
        projectId,
        projectWorktree,
        originChatId: ctx.chat?.id,
        originThreadId,
      },
    },
    getScopeKeyFromContext(ctx),
  );
  await ctx.reply(t("remote_se.prompt_chat_id"));
}

export async function remoteSeCommand(inputCtx: CommandContext<Context>): Promise<void> {
  const ctx = resolveAdminRemoteOriginContext(inputCtx, getTopicSessionBinding) ?? inputCtx;
  const scope = getScopeFromContext(ctx);
  if (scope?.context !== SCOPE_CONTEXT.GROUP_GENERAL) {
    await ctx.reply(t("remote_se.only_in_general"));
    return;
  }
  const currentProject = getCurrentProject(scope.key);
  if (!currentProject) {
    await ctx.reply(t("bot.project_not_selected"));
    return;
  }
  const bindings = Object.values(getTopicSessionBindings()).filter((binding) => binding.isRemote);
  if (bindings.length === 0) {
    await startRemoteSeWizard(ctx, currentProject.id, currentProject.worktree, scope.threadId);
    return;
  }
  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "callback",
      metadata: {
        projectId: currentProject.id,
        projectWorktree: currentProject.worktree,
        originChatId: ctx.chat.id,
        originThreadId: scope.threadId,
      },
    },
    scope.key,
  );
  await ctx.reply(t("remote_se.menu_title"), { reply_markup: buildSessionsKeyboard(bindings) });
}

function parseTargetChatId(ctx: Context): number | null {
  const forwarded = ctx.message?.forward_origin;
  if (forwarded?.type === "chat") {
    return forwarded.sender_chat.id;
  }
  const text = ctx.message?.text?.trim() ?? "";
  if (!/^-?\d+$/.test(text)) {
    return null;
  }
  // Supergroup IDs in the Bot API carry a -100 prefix; accept the bare ID shown by clients.
  return text.startsWith("-") ? Number(text) : Number(`-100${text}`);
}

function parseAllowedUsers(text: string): readonly number[] {
  return text
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}

export async function handleRemoteSeInput(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  const stage = state?.metadata.stage;
  if (state?.kind !== "custom" || typeof stage !== "string" || !stage.startsWith("remote_se:")) {
    return false;
  }
  if (stage === INTERACTION_STAGE.CHAT_ID) {
    const targetChatId = parseTargetChatId(ctx);
    if (targetChatId === null) {
      await ctx.reply(t("remote_se.invalid_chat_id"));
      return true;
    }
    const permissions = await validateRemoteSePermissions(ctx.api, targetChatId);
    if (permissions.kind !== "valid") {
      interactionManager.transition(
        {
          expectedInput: "callback",
          metadata: { ...state.metadata, stage: INTERACTION_STAGE.PERMISSIONS, targetChatId },
        },
        scopeKey,
      );
      await ctx.reply(getPermissionsPrompt(permissions), {
        reply_markup: buildPermissionsKeyboard(),
      });
      return true;
    }
    interactionManager.transition(
      {
        expectedInput: "text",
        metadata: { ...state.metadata, stage: INTERACTION_STAGE.ALLOWED_USERS, targetChatId },
      },
      scopeKey,
    );
    await ctx.reply(t("remote_se.prompt_users"));
    return true;
  }
  if (stage === INTERACTION_STAGE.ALLOWED_USERS || stage === INTERACTION_STAGE.EDIT_USERS) {
    const allowedUserIds = parseAllowedUsers(ctx.message?.text ?? "");
    if (allowedUserIds.length === 0) {
      await ctx.reply(t("remote_se.invalid_users"));
      return true;
    }
    if (stage === INTERACTION_STAGE.EDIT_USERS) {
      const chatId = state.metadata.editChatId;
      const threadId = state.metadata.editThreadId;
      if (typeof chatId === "number" && typeof threadId === "number") {
        const binding = getTopicBinding(chatId, threadId);
        if (binding) {
          setTopicSessionBinding(`${chatId}:${threadId}`, {
            ...binding,
            allowedUserIds: [...allowedUserIds],
          });
        }
        setGroupAllowedUserIds(chatId, allowedUserIds);
      }
      interactionManager.clear(INTERACTION_CLEAR_REASON.MANUAL, scopeKey);
      await ctx.reply(t("remote_se.users_updated"));
      return true;
    }
    const allowedCommands = getRemoteSelectableCommandNames();
    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: {
          ...state.metadata,
          stage: INTERACTION_STAGE.ALLOWED_COMMANDS,
          allowedUserIds,
          allowedCommands,
        },
      },
      scopeKey,
    );
    await ctx.reply(t("remote_se.prompt_commands"), {
      reply_markup: buildCommandsKeyboard(allowedCommands),
    });
    return true;
  }
  return false;
}
