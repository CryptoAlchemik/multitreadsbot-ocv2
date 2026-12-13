import { randomBytes } from "node:crypto";
import type { CommandContext, Context } from "grammy";
import { CHAT_TYPE, TELEGRAM_CHAT_FIELD } from "../constants.js";
import {
  GENERAL_TOPIC_THREAD_ID,
  GLOBAL_SCOPE_KEY,
  SCOPE_CONTEXT,
  createScopeKeyFromParams,
  getScopeFromContext,
  resolveAdminRemoteOriginContext,
} from "../scope.js";
import { getClientForScope } from "../../server/client-scope.js";
import {
  getCurrentProject,
  getTopicSessionBinding,
  setCurrentProject,
  TOPIC_SESSION_STATUS,
} from "../../settings/manager.js";
import { setCurrentSession, type SessionInfo } from "../../session/manager.js";
import { registerTopicSessionBinding } from "../../topic/manager.js";
import { TOPIC_COLORS } from "../../topic/colors.js";
import { buildTopicLink } from "../../book/topic.js";
import { saveBook, type StoredBookState } from "../../book/progress.js";
import { formatBookError } from "../../book/error-format.js";
import { handleAllBooksCommand } from "./all-books.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";

function isForumSupergroup(ctx: Context): boolean {
  return (
    ctx.chat?.type === CHAT_TYPE.SUPERGROUP &&
    Reflect.get(ctx.chat, TELEGRAM_CHAT_FIELD.IS_FORUM) === true
  );
}

function isGeneralTopic(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  return (
    scope?.context === SCOPE_CONTEXT.GROUP_GENERAL &&
    (scope.threadId === null || scope.threadId === GENERAL_TOPIC_THREAD_ID)
  );
}

export async function handleWhisperBookCommand(inputCtx: CommandContext<Context>): Promise<void> {
  if (inputCtx.match.trim().toLowerCase() === "all") {
    await handleAllBooksCommand(inputCtx);
    return;
  }

  const ctx = resolveAdminRemoteOriginContext(inputCtx, getTopicSessionBinding) ?? inputCtx;
  if (!ctx.chat || !isForumSupergroup(ctx) || !isGeneralTopic(ctx)) {
    await ctx.reply(t("book.wrong_place"));
    return;
  }

  const scope = getScopeFromContext(ctx);
  const scopeKey = scope?.key ?? GLOBAL_SCOPE_KEY;

  try {
    const { client, serverId } = await getClientForScope(scopeKey);
    const currentProject = getCurrentProject(scopeKey);
    if (!currentProject) {
      await ctx.reply(t("book.project_not_selected"));
      return;
    }

    const session = await client.session.create({
      location: { directory: currentProject.worktree },
    });

    const topicTitle = t("book.topic_placeholder");
    const createdTopic = await ctx.api.createForumTopic(ctx.chat.id, topicTitle, {
      icon_color: TOPIC_COLORS.BLUE,
    });
    const topicThreadId = createdTopic.message_thread_id;

    const topicScopeKey = createScopeKeyFromParams({
      chatId: ctx.chat.id,
      threadId: topicThreadId,
      context: SCOPE_CONTEXT.GROUP_TOPIC,
    });

    const sessionInfo: SessionInfo = {
      serverId,
      id: session.id,
      title: session.title ?? t("book.default_session_title"),
      directory: currentProject.worktree,
    };

    setCurrentProject({ ...currentProject, serverId }, topicScopeKey);
    setCurrentSession(sessionInfo, topicScopeKey);

    registerTopicSessionBinding({
      serverId,
      scopeKey: topicScopeKey,
      chatId: ctx.chat.id,
      threadId: topicThreadId,
      sessionId: session.id,
      projectId: currentProject.id,
      projectWorktree: currentProject.worktree,
      topicName: topicTitle,
      status: TOPIC_SESSION_STATUS.ACTIVE,
    });

    const bookId = randomBytes(4).toString("hex");
    const bookState: StoredBookState = {
      id: bookId,
      chatId: ctx.chat.id,
      threadId: topicThreadId,
      userId: ctx.from?.id ?? 0,
      title: "",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      status: "awaiting_file",
      sessionId: session.id,
      serverId,
      updatedAt: Date.now(),
    };
    saveBook(bookState);

    await ctx.api.sendMessage(ctx.chat.id, t("book.send_file_prompt"), {
      message_thread_id: topicThreadId,
    });

    const link = buildTopicLink({
      chatId: ctx.chat.id,
      threadId: topicThreadId,
      username: ctx.chat.username,
    });

    await ctx.reply(
      link ? t("book.topic_created", { link }) : t("book.topic_created_no_link"),
    );

    logger.info(`[WhisperBook] Created book topic: thread=${topicThreadId}, bookId=${bookId}`);
  } catch (err) {
    logger.error("[WhisperBook] Error in /whisper_book command", err);
    await ctx.reply(t("book.error_generic", { error: formatBookError(t, err) }));
  }
}
