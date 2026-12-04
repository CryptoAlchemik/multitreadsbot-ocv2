import { stat } from "node:fs/promises";
import { InlineKeyboard } from "grammy";
import type { CommandContext, Context } from "grammy";
import { config } from "../../config.js";
import { getGitWorktreeContext } from "../../git/worktree.js";
import { getDateLocale, t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import type { OpenCodeClientV2 } from "../../opencode/client.js";
import { getCurrentProject } from "../../settings/manager.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import { GENERAL_TOPIC_THREAD_ID, GLOBAL_SCOPE_KEY, getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions, isTopicScope, SCOPE_CONTEXT } from "../scope.js";
import { BOT_I18N_KEY, CHAT_TYPE, TELEGRAM_CHAT_FIELD } from "../constants.js";
import { appendInlineMenuCancelButton, replyWithInlineMenu } from "../handlers/inline-menu.js";
import { appendPeriodButtons, buildServerSessionsKeyboard, loadServerSessionsForPeriod, parsePeriodCallback } from "./session-periods-menu.js";
import { parseSessionPeriod, type SessionPeriod } from "../../session/periods.js";
import { isTelegramMessageNotModifiedError } from "../utils/send-with-markdown-fallback.js";
import { isSessionListCallback } from "./sessions-callbacks.js";
import {
  buildSessionPageCallback,
  parseSessionPageCallback,
  SESSION_CALLBACK_PREFIX,
} from "./sessions-callbacks.js";
export {
  buildSessionPageCallback,
  isSessionListCallback,
  parseSessionIdCallback,
  parseSessionPageCallback,
  SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX,
  SESSION_CALLBACK_PREFIX,
  SESSION_PAGE_CALLBACK_PREFIX,
} from "./sessions-callbacks.js";

export function isGeneralForumScope(ctx: Context): boolean {
  const scope = getScopeFromContext(ctx);
  return Boolean(ctx.chat?.type === CHAT_TYPE.SUPERGROUP &&
    Reflect.get(ctx.chat, TELEGRAM_CHAT_FIELD.IS_FORUM) === true &&
    scope?.context === SCOPE_CONTEXT.GROUP_GENERAL &&
    (scope.threadId === null || scope.threadId === GENERAL_TOPIC_THREAD_ID));
}

export type SessionListItem = {
  id: string;
  title: string;
  directory: string;
  worktreeLabel: string;
  time: { created: number; archived?: number };
};

export type SessionPage = {
  sessions: SessionListItem[];
  hasNext: boolean;
  page: number;
  includeArchived: boolean;
};

export function formatSessionsSelectText(page: number, includeArchived: boolean): string {
  if (includeArchived) {
    return page === 0 ? t("sessions.select_with_archived") : t("sessions.select_with_archived_page", { page: page + 1 });
  }
  return page === 0 ? t("sessions.select") : t("sessions.select_page", { page: page + 1 });
}

function getSessionArchivedAt(session: {
  time: { archived?: number };
  metadata?: { [key: string]: unknown };
}): number | undefined {
  if (session.time.archived !== undefined) return session.time.archived;
  const archived = session.metadata?.archived;
  return typeof archived === "number" ? archived : undefined;
}

type SessionPageRequest = {
  readonly client: Pick<OpenCodeClientV2, "session">;
  readonly directory: string;
  readonly page: number;
  readonly pageSize: number;
  readonly includeArchived: boolean;
  readonly directories?: readonly { readonly path: string; readonly label: string }[];
};

async function loadSessionPage(request: SessionPageRequest): Promise<SessionPage> {
  const { client, directory, page, pageSize, includeArchived } = request;
  const directories = request.directories ?? [{ path: directory, label: "" }];
  const directoryResults = await Promise.all(directories.map(async ({ path: sessionDirectory, label }) => {
    if (sessionDirectory !== directory) {
      try {
        await stat(sessionDirectory);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          logger.warn(`[Sessions] Skipping unavailable Git worktree: ${sessionDirectory}`);
          return [];
        }
        throw error;
      }
    }
    const directorySessions: SessionListItem[] = [];
    let cursor: string | null | undefined;
    do {
      const result = await client.session.list({
        directory: sessionDirectory,
        parentID: null,
        limit: pageSize,
        ...(cursor ? { cursor } : {}),
      });
      directorySessions.push(...result.data
        .map((session) => ({ session, archived: getSessionArchivedAt(session) }))
        .filter(({ archived }) => includeArchived || archived === undefined)
        .map(({ session, archived }) => ({
          id: session.id,
          title: session.title ?? t("session.untitled_title"),
          directory: session.location.directory,
          worktreeLabel: label,
          time: { created: session.time.created, ...(archived === undefined ? {} : { archived }) },
        })));
      cursor = result.cursor.next;
    } while (cursor);
    return directorySessions;
  }));
  const sessions = Array.from(new Map(directoryResults.flat().map((session) => [session.id, session])).values());
  if (directories.length > 1) sessions.sort((left, right) => right.time.created - left.time.created);
  const firstVisibleIndex = page * pageSize;
  const visibleSessions = sessions.slice(firstVisibleIndex, firstVisibleIndex + pageSize);
  const hasNext = sessions.length > firstVisibleIndex + pageSize;
  logger.debug(`[Sessions] Loaded page=${page + 1}, includeArchived=${includeArchived}, pageSize=${pageSize}, items=${visibleSessions.length}, hasNext=${hasNext}`);
  return { sessions: visibleSessions, hasNext, page, includeArchived };
}

export function buildSessionsKeyboard(pageData: SessionPage, pageSize: number, withPeriodPicker = false): InlineKeyboard {
  const keyboard = withPeriodPicker ? appendPeriodButtons(new InlineKeyboard(), null) : new InlineKeyboard();
  const localeForDate = getDateLocale();
  const pageStartIndex = pageData.page * pageSize;
  pageData.sessions.forEach((session, index) => {
    const date = new Date(session.time.created).toLocaleDateString(localeForDate);
    const worktree = session.worktreeLabel ? ` · ${session.worktreeLabel}` : "";
    keyboard.text(`${pageStartIndex + index + 1}. ${session.title}${worktree} (${date})`, `${SESSION_CALLBACK_PREFIX}${session.id}`).row();
  });
  if (pageData.page > 0) keyboard.text(t("sessions.button.prev_page"), buildSessionPageCallback(pageData.page - 1, pageData.includeArchived));
  if (pageData.hasNext) keyboard.text(t("sessions.button.next_page"), buildSessionPageCallback(pageData.page + 1, pageData.includeArchived));
  if (pageData.page > 0 || pageData.hasNext) keyboard.row();
  if (!pageData.includeArchived) keyboard.text(t("sessions.button.show_archived"), buildSessionPageCallback(0, true)).row();
  return keyboard;
}

export async function getProjectSessionDirectories(directory: string): Promise<{ path: string; label: string }[]> {
  const worktrees = (await getGitWorktreeContext(directory))?.worktrees ?? [];
  return worktrees.length > 0
    ? worktrees.map(({ path: worktreePath, branch }) => ({
        path: worktreePath,
        label: branch ?? worktreePath.split(/[\\/]/).filter(Boolean).at(-1) ?? worktreePath,
      }))
    : [{ path: directory, label: "" }];
}

export async function handleSessionPageCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(SESSION_CALLBACK_PREFIX)) return false;
  const scopeKey = getScopeKeyFromContext(ctx);
  const page = parseSessionPageCallback(data);
  const period = parsePeriodCallback(data);
  if (!isSessionListCallback(data)) return false;
  if (!period && !isGeneralForumScope(ctx) && !getCurrentProject(scopeKey)) {
    await ctx.answerCallbackQuery();
    await ctx.reply(t("sessions.select_project_first"), getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null));
    return true;
  }
  try {
    const pageSize = config.bot.sessionsListLimit;
    const { client, server } = await getClientForScope(scopeKey);
    if (period) {
      const pageData = await loadServerSessionsForPeriod(client, period.period, period.page, pageSize);
      const keyboard = appendInlineMenuCancelButton(buildServerSessionsKeyboard(pageData, pageSize), "session");
      await ctx.editMessageText(`${t("sessions.select")}\n\n${formatServerLabel(server)}`, { reply_markup: keyboard });
      await ctx.answerCallbackQuery();
      return true;
    }
    const project = getCurrentProject(scopeKey);
    if (!project || !page) return true;
    const pageData = await loadSessionPage({
      client,
      directory: project.worktree,
      page: page.page,
      pageSize,
      includeArchived: page.includeArchived,
      directories: await getProjectSessionDirectories(project.worktree),
    });
    if (pageData.sessions.length === 0) {
      await ctx.answerCallbackQuery({ text: t("sessions.page_empty_callback") });
      return true;
    }
    const keyboard = appendInlineMenuCancelButton(buildSessionsKeyboard(pageData, pageSize, isGeneralForumScope(ctx)), "session");
    await ctx.editMessageText(`${formatSessionsSelectText(pageData.page, pageData.includeArchived)}\n\n${formatServerLabel(server)}`, { reply_markup: keyboard });
    await ctx.answerCallbackQuery();
  } catch (error) {
    if (isTelegramMessageNotModifiedError(error)) {
      logger.debug("[Sessions] Period page edit ignored: message is not modified");
      await ctx.answerCallbackQuery();
      return true;
    }
    logger.error("[Sessions] Error loading sessions page:", error);
    await ctx.answerCallbackQuery({ text: t("sessions.page_load_error_callback") });
  }
  return true;
}

export async function sessionsCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    const scope = getScopeFromContext(ctx);
    const scopeKey = scope?.key ?? GLOBAL_SCOPE_KEY;
    if (isTopicScope(scope)) {
      await ctx.reply(t(BOT_I18N_KEY.SESSIONS_TOPIC_LOCKED), getThreadSendOptions(scope?.threadId ?? null));
      return;
    }
    const pageSize = config.bot.sessionsListLimit;
    const { client, server } = await getClientForScope(scopeKey);
    const currentProject = getCurrentProject(scopeKey);
    if (isGeneralForumScope(ctx) && !currentProject) {
      const args = ctx.match?.trim() || "";
      const period: SessionPeriod = parseSessionPeriod(args) ?? "now";
      const pageData = await loadServerSessionsForPeriod(client, period, 0, pageSize);
      await replyWithInlineMenu(ctx, {
        menuKind: "session",
        text: `${t("sessions.select")}\n\n${formatServerLabel(server)}`,
        keyboard: buildServerSessionsKeyboard(pageData, pageSize),
      });
      return;
    }
    if (!currentProject) {
      await ctx.reply(t("sessions.project_not_selected"));
      return;
    }
    const directories = await getProjectSessionDirectories(currentProject.worktree);
    const firstPage = await loadSessionPage({
      client,
      directory: currentProject.worktree,
      page: 0,
      pageSize,
      includeArchived: false,
      directories,
    });
    logger.debug(`[Sessions] Found ${firstPage.sessions.length} sessions on page 1`);
    firstPage.sessions.forEach(({ title, directory: sessionDirectory }) => logger.debug(`[Sessions] Session: ${title} | ${sessionDirectory}`));
    if (firstPage.sessions.length === 0) {
      await ctx.reply(t("sessions.empty"));
      return;
    }
    await replyWithInlineMenu(ctx, {
      menuKind: "session",
      text: `${formatSessionsSelectText(firstPage.page, firstPage.includeArchived)}\n\n${formatServerLabel(server)}`,
      keyboard: buildSessionsKeyboard(firstPage, pageSize, isGeneralForumScope(ctx)),
    });
  } catch (error) {
    logger.error("[Sessions] Error fetching sessions:", error);
    await ctx.reply(t("sessions.fetch_error"));
  }
}
