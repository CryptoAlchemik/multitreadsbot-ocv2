import type { Context } from "grammy";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { t } from "../../i18n/index.js";
import { getScopeKeyFromContext } from "../scope.js";
import { getTopicBinding } from "../../topic/manager.js";
import { validateRemoteSePermissions } from "./remote_se_permissions.js";
import { createRemoteSession, type RemoteSeApprovalMode } from "./remote_se_session.js";
import {
  INTERACTION_STAGE,
  buildPermissionsKeyboard,
  getPermissionsPrompt,
  startRemoteSeWizard,
} from "./remote_se_wizard.js";

type RemoteSeDeps = {
  readonly ensureEventSubscription: (serverId: string, directory: string) => Promise<void>;
};

function parseApprovalMode(data: string): RemoteSeApprovalMode | null {
  const approvalMode = data.slice("remote_se:mode:".length);
  return approvalMode === "admin" || approvalMode === "local" ? approvalMode : null;
}

export async function handleRemoteSeCallback(
  ctx: Context,
  deps: RemoteSeDeps,
): Promise<boolean> {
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
  if (data === "remote_se:permissions:retry" || data === "remote_se:permissions:skip") {
    const targetChatId = state?.metadata.targetChatId;
    if (typeof targetChatId !== "number") {
      return false;
    }
    await ctx.answerCallbackQuery();
    // "skip" re-validates too, so only the anonymity warning can be bypassed.
    const permissions = await validateRemoteSePermissions(ctx.api, targetChatId);
    const skipAnonymity =
      data === "remote_se:permissions:skip" && permissions.kind === "not_anonymous";
    if (permissions.kind !== "valid" && !skipAnonymity) {
      await ctx.editMessageText(getPermissionsPrompt(permissions), {
        reply_markup: buildPermissionsKeyboard(permissions),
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
  if (data.startsWith("remote_se:edit:") && state) {
    const parts = data.split(":");
    const chatId = Number(parts[2]);
    const threadId = Number(parts[3]);
    if (!Number.isInteger(chatId) || !Number.isInteger(threadId)) {
      return false;
    }
    const binding = getTopicBinding(chatId, threadId);
    if (!binding) {
      return false;
    }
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
  const approvalMode = parseApprovalMode(data);
  if (approvalMode === null) {
    return false;
  }
  return createRemoteSession(ctx, state, {
    scopeKey,
    approvalMode,
    ensureEventSubscription: deps.ensureEventSubscription,
  });
}
