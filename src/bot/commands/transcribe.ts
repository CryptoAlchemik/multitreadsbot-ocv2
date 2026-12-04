import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { getTopicSessionBinding } from "../../settings/manager.js";
import { logger } from "../../utils/logger.js";
import {
  buildTopicLink,
  createTranscribeTopic,
  getTranscribeTopic,
} from "../../transcribe/topic.js";
import {
  GENERAL_TOPIC_THREAD_ID,
  SCOPE_CONTEXT,
  getScopeFromContext,
  resolveAdminRemoteOriginContext,
} from "../scope.js";
import { CHAT_TYPE, TELEGRAM_CHAT_FIELD } from "../constants.js";

function isForumSupergroup(ctx: Context): boolean {
  return (
    ctx.chat?.type === CHAT_TYPE.SUPERGROUP &&
    Reflect.get(ctx.chat, TELEGRAM_CHAT_FIELD.IS_FORUM) === true
  );
}

/** True when the context is the General topic of a forum supergroup. */
export function isGeneralForumTopic(ctx: Context): boolean {
  if (!ctx.chat || !isForumSupergroup(ctx)) {
    return false;
  }
  const scope = getScopeFromContext(ctx);
  return (
    scope?.context === SCOPE_CONTEXT.GROUP_GENERAL &&
    (scope.threadId === null || scope.threadId === GENERAL_TOPIC_THREAD_ID)
  );
}

/** Creates the transcription topic from the General topic of a forum group. */
export async function handleTranscribeCommand(inputCtx: CommandContext<Context>): Promise<void> {
  const ctx = resolveAdminRemoteOriginContext(inputCtx, getTopicSessionBinding) ?? inputCtx;
  if (!ctx.chat || !isGeneralForumTopic(ctx)) {
    await ctx.reply(t("transcribe.wrong_place"));
    return;
  }

  const existing = getTranscribeTopic();
  if (existing && existing.chatId === ctx.chat.id) {
    const link = buildTopicLink({
      chatId: existing.chatId,
      threadId: existing.threadId,
      username: ctx.chat.username,
    });
    await ctx.reply(
      link ? t("transcribe.topic_exists", { link }) : t("transcribe.topic_exists_no_link"),
    );
    return;
  }

  try {
    await createTranscribeTopic(ctx.api, ctx.chat.id);
  } catch (err) {
    logger.error("[Transcribe] Failed to create transcription topic:", err);
    await ctx.reply(t("transcribe.error", { error: "topic creation failed" }));
  }
}
