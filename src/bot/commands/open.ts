import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify } from "node:util";
import { CommandContext, Context, InlineKeyboard } from "grammy";
import {
  activateInlineMenu,
  appendInlineMenuCancelButton,
  ensureActiveInlineMenu,
  replyWithInlineMenu,
} from "../handlers/inline-menu.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { interactionManager } from "../../interaction/manager.js";
import { getCurrentProject, getProjectTag, setProjectTag } from "../../settings/manager.js";
import { retagProjectTopics } from "../../topic/title-sync.js";
import {
  pathToDisplayPath,
  scanDirectory,
  buildEntryLabel,
  buildTreeHeader,
  isScanError,
  MAX_ENTRIES_PER_PAGE,
  type DirectoryEntry,
} from "../utils/file-tree.js";
import { getBrowserRoots, isWithinAllowedRoot, isAllowedRoot } from "../utils/browser-roots.js";
import { upsertSessionDirectory } from "../../session/cache-manager.js";
import { getProjectByWorktree } from "../../project/manager.js";
import { switchToProject } from "../utils/switch-project.js";
import { logger } from "../../utils/logger.js";
import { safeBackgroundTask } from "../../utils/safe-background-task.js";
import { t } from "../../i18n/index.js";
import {
  SCOPE_CONTEXT,
  getScopeFromContext,
  getScopeKeyFromContext,
  getThreadSendOptions,
} from "../scope.js";
import { BOT_I18N_KEY } from "../constants.js";
import {
  formatPinnedProjectSelection,
  getProjectFolderName,
  getProjectLockState,
  pinProjectSelectionMessage,
} from "./projects.js";
import { getClientForScope } from "../../server/client-scope.js";
import { formatServerLabel } from "../../server/labels.js";
import type { ServerConfig } from "../../server/types.js";

const CALLBACK_PREFIX = "open:";
const CALLBACK_NAV_PREFIX = "open:nav:";
const CALLBACK_SELECT_PREFIX = "open:sel:";
const CALLBACK_CREATE_PREFIX = "open:new:";
const CALLBACK_PAGE_PREFIX = "open:pg:";
const CALLBACK_ROOTS = "open:roots";
const CALLBACK_FOLDER_CANCEL = "open:folder_cancel";
const CALLBACK_TAG_START = "open:tag";
const CALLBACK_TAG_REMOVE = "open:tag_rm";
const CALLBACK_TAG_SCOPE_NEW = "open:tag_new";
const CALLBACK_TAG_SCOPE_ALL = "open:tag_all";
const CALLBACK_TAG_CANCEL = "open:tag_cancel";
const STAGE_FOLDER_NAME = "open:folder_name";
const STAGE_TAG = "open:tag";
const STAGE_TAG_SCOPE = "open:tag_scope";
const OPEN_INPUT_EXPIRES_IN_MS = 10 * 60 * 1000;
const MAX_FOLDER_NAME_LENGTH = 100;
const MAX_TAG_LENGTH = 16;
const MAX_BUTTON_LABEL_LENGTH = 64;
const PAGE_SEPARATOR = "|";
const execFileAsync = promisify(execFile);

const pathIndex = new Map<string, string>();
let pathCounter = 0;

function truncateLabel(label: string, maxLen: number = MAX_BUTTON_LABEL_LENGTH): string {
  if (label.length <= maxLen) {
    return label;
  }

  return `${label.slice(0, Math.max(0, maxLen - 3))}...`;
}

export function clearOpenPathIndex(): void {
  pathIndex.clear();
  pathCounter = 0;
}

function encodePathForCallback(prefix: string, fullPath: string, reserveBytes: number = 0): string {
  const naive = `${prefix}${fullPath}`;
  if (Buffer.byteLength(naive, "utf-8") + reserveBytes <= 64) {
    return naive;
  }

  const key = `#${pathCounter++}`;
  pathIndex.set(key, fullPath);
  return `${prefix}${key}`;
}

function decodePathFromCallback(prefix: string, data: string): string | null {
  if (!data.startsWith(prefix)) {
    return null;
  }

  const raw = data.slice(prefix.length);
  if (raw.startsWith("#")) {
    return pathIndex.get(raw) ?? null;
  }

  return raw;
}

function encodePaginationCallback(currentPath: string, page: number): string {
  const pageSuffix = `${PAGE_SEPARATOR}${page}`;
  const reserveBytes = Buffer.byteLength(pageSuffix, "utf-8");
  const pathRef = encodePathForCallback(CALLBACK_PAGE_PREFIX, currentPath, reserveBytes);
  return `${pathRef}${pageSuffix}`;
}

function decodePaginationCallback(data: string): { path: string; page: number } | null {
  if (!data.startsWith(CALLBACK_PAGE_PREFIX)) {
    return null;
  }

  const payload = data.slice(CALLBACK_PAGE_PREFIX.length);
  const separatorIndex = payload.lastIndexOf(PAGE_SEPARATOR);
  if (separatorIndex < 0) {
    return null;
  }

  const pathRef = payload.slice(0, separatorIndex);
  const page = Number.parseInt(payload.slice(separatorIndex + 1), 10);
  if (Number.isNaN(page)) {
    return null;
  }

  const resolvedPath = pathRef.startsWith("#") ? (pathIndex.get(pathRef) ?? null) : pathRef;
  if (resolvedPath === null) {
    return null;
  }

  return { path: resolvedPath, page };
}

function getServerSshAlias(server: ServerConfig | undefined): string | null {
  const management = server?.management;
  if (!management || !("sshAlias" in management)) {
    return null;
  }

  return management.sshAlias ?? null;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function scanDirectoryForServer(
  dirPath: string,
  page: number,
  server: ServerConfig | undefined,
) {
  const sshAlias = getServerSshAlias(server);
  if (!sshAlias) {
    return scanDirectory(dirPath, page);
  }

  try {
    const command = [
      `test -d ${shellQuote(dirPath)}`,
      `find ${shellQuote(dirPath)} -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%f\\t%p\\n'`,
    ].join(" && ");
    const { stdout } = await execFileAsync("ssh", [sshAlias, command], { timeout: 10000 });
    const entries: DirectoryEntry[] = stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const [name, fullPath] = line.split("\t", 2);
        return { name, fullPath };
      })
      .filter((entry) => entry.name && entry.fullPath)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const totalPages = Math.max(1, Math.ceil(entries.length / MAX_ENTRIES_PER_PAGE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const start = safePage * MAX_ENTRIES_PER_PAGE;
    const hasParent = dirPath !== path.parse(dirPath).root;

    return {
      entries: entries.slice(start, start + MAX_ENTRIES_PER_PAGE),
      totalCount: entries.length,
      page: safePage,
      currentPath: dirPath,
      displayPath: pathToDisplayPath(dirPath),
      hasParent,
      parentPath: hasParent ? path.dirname(dirPath) : null,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Unknown error",
      code: "UNKNOWN" as const,
    };
  }
}

async function createDirectoryForServer(
  directory: string,
  server: ServerConfig | undefined,
): Promise<void> {
  const sshAlias = getServerSshAlias(server);
  if (!sshAlias) {
    await mkdir(directory, { recursive: false });
    return;
  }

  await execFileAsync("ssh", [sshAlias, `mkdir ${shellQuote(directory)}`], { timeout: 10000 });
}

interface OpenTarget {
  server: ServerConfig | undefined;
  serverId: string | undefined;
}

async function getOpenTarget(ctx: Context): Promise<OpenTarget> {
  const { server, serverId } = await getClientForScope(getScopeKeyFromContext(ctx));
  return { server, serverId };
}

function formatBrowseText(text: string, server: ServerConfig | undefined): string {
  return server ? `${formatServerLabel(server)}\n${text}` : text;
}

function buildBrowseKeyboard(
  entries: DirectoryEntry[],
  currentPath: string,
  hasParent: boolean,
  page: number,
  totalCount: number,
  serverId?: string,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const totalPages = Math.max(1, Math.ceil(totalCount / MAX_ENTRIES_PER_PAGE));

  for (const entry of entries) {
    const tag = getProjectTag(serverId, entry.fullPath);
    const label = tag ? `${tag} ${buildEntryLabel(entry)}` : buildEntryLabel(entry);
    keyboard
      .text(truncateLabel(label), encodePathForCallback(CALLBACK_NAV_PREFIX, entry.fullPath))
      .row();
  }

  const atRoot = isAllowedRoot(currentPath);
  const showUp = hasParent && !atRoot;
  const showRoots = getBrowserRoots().length > 1;

  if (showUp || showRoots) {
    if (showUp) {
      keyboard.text(
        t("open.back"),
        encodePathForCallback(CALLBACK_NAV_PREFIX, path.dirname(currentPath)),
      );
    }

    if (showRoots) {
      keyboard.text(t("open.roots"), CALLBACK_ROOTS);
    }

    keyboard.row();
  }

  if (totalPages > 1) {
    if (page > 0) {
      keyboard.text(t("open.prev_page"), encodePaginationCallback(currentPath, page - 1));
    }

    if (page < totalPages - 1) {
      keyboard.text(t("open.next_page"), encodePaginationCallback(currentPath, page + 1));
    }

    keyboard.row();
  }

  keyboard.text(
    t("open.select_current"),
    encodePathForCallback(CALLBACK_SELECT_PREFIX, currentPath),
  );

  keyboard
    .row()
    .text(t("open.create_folder"), encodePathForCallback(CALLBACK_CREATE_PREFIX, currentPath));

  return keyboard;
}

async function renderBrowseView(
  dirPath: string,
  page: number = 0,
  { server, serverId }: Partial<OpenTarget> = {},
) {
  const result = await scanDirectoryForServer(dirPath, page, server);
  if (isScanError(result)) {
    return { error: result.error };
  }

  const totalPages = Math.max(1, Math.ceil(result.totalCount / MAX_ENTRIES_PER_PAGE));

  return {
    text: buildTreeHeader(result.displayPath, result.totalCount, result.page, totalPages),
    keyboard: buildBrowseKeyboard(
      result.entries,
      result.currentPath,
      result.hasParent,
      result.page,
      result.totalCount,
      serverId,
    ),
  };
}

function buildRootsKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();

  for (const root of getBrowserRoots()) {
    keyboard
      .text(
        truncateLabel(`📂 ${pathToDisplayPath(root)}`),
        encodePathForCallback(CALLBACK_NAV_PREFIX, root),
      )
      .row();
  }

  return keyboard;
}

function isValidFolderName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= MAX_FOLDER_NAME_LENGTH &&
    !name.startsWith(".") &&
    !/[\\/\0\n\r]/.test(name)
  );
}

function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const { code, message, stderr } = error as {
    code?: unknown;
    message?: unknown;
    stderr?: unknown;
  };
  return (
    code === "EEXIST" ||
    [message, stderr].some((value) => typeof value === "string" && value.includes("File exists"))
  );
}

function buildCancelKeyboard(callbackData: string): InlineKeyboard {
  return new InlineKeyboard().text(t("inline.button.cancel"), callbackData);
}

function getCallbackMessageId(ctx: Context): number | null {
  const message = ctx.callbackQuery?.message;
  return message && "message_id" in message ? message.message_id : null;
}

async function promptFolderName(ctx: Context, parentPath: string): Promise<void> {
  if (!isWithinAllowedRoot(parentPath)) {
    await ctx.answerCallbackQuery({ text: t("open.access_denied") });
    return;
  }

  const messageId = getCallbackMessageId(ctx);
  if (messageId === null || !ctx.chat) {
    await ctx.answerCallbackQuery({ text: t("callback.processing_error") });
    return;
  }

  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "mixed",
      expiresInMs: OPEN_INPUT_EXPIRES_IN_MS,
      metadata: { stage: STAGE_FOLDER_NAME, parentPath, messageId, chatId: ctx.chat.id },
    },
    getScopeKeyFromContext(ctx),
  );

  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    t("open.folder_name_prompt", { parent: pathToDisplayPath(parentPath) }),
    { reply_markup: buildCancelKeyboard(CALLBACK_FOLDER_CANCEL) },
  );
}

async function restoreBrowseMenu(
  ctx: Context,
  scopeKey: string,
  chatId: number,
  messageId: number,
  parentPath: string,
): Promise<boolean> {
  const target = await getOpenTarget(ctx);
  const view = await renderBrowseView(parentPath, 0, target);
  if ("error" in view) {
    await ctx.api.editMessageText(chatId, messageId, t("open.scan_error", { error: view.error }));
    return false;
  }

  await ctx.api.editMessageText(chatId, messageId, formatBrowseText(view.text, target.server), {
    reply_markup: appendInlineMenuCancelButton(view.keyboard, "open"),
  });
  activateInlineMenu(scopeKey, "open", messageId);
  return true;
}

async function cancelFolderName(ctx: Context): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  const { parentPath, messageId, chatId } = state?.metadata ?? {};
  if (
    state?.metadata.stage !== STAGE_FOLDER_NAME ||
    typeof parentPath !== "string" ||
    typeof messageId !== "number" ||
    typeof chatId !== "number"
  ) {
    await ctx.answerCallbackQuery({ text: t("inline.inactive_callback"), show_alert: true });
    return;
  }

  interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_CANCELLED, scopeKey);
  await ctx.answerCallbackQuery({ text: t("inline.cancelled_callback") });
  await restoreBrowseMenu(ctx, scopeKey, chatId, messageId, parentPath);
}

async function handleFolderNameInput(
  ctx: Context,
  metadata: Record<string, unknown>,
): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const sendOptions = getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null);
  const { parentPath, messageId, chatId } = metadata;
  if (
    typeof parentPath !== "string" ||
    typeof messageId !== "number" ||
    typeof chatId !== "number"
  ) {
    interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_CANCELLED, scopeKey);
    return;
  }

  const name = (ctx.message?.text ?? "").trim();
  if (!isValidFolderName(name)) {
    await ctx.reply(t("open.folder_name_invalid"), sendOptions);
    return;
  }

  const newFolderPath = path.join(parentPath, name);
  if (!isWithinAllowedRoot(parentPath) || !isWithinAllowedRoot(newFolderPath)) {
    await ctx.reply(t("open.access_denied"), sendOptions);
    return;
  }

  try {
    const { server } = await getOpenTarget(ctx);
    await createDirectoryForServer(newFolderPath, server);
    interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_COMPLETED, scopeKey);
    await restoreBrowseMenu(ctx, scopeKey, chatId, messageId, parentPath);
  } catch (error) {
    if (isAlreadyExistsError(error)) {
      await ctx.reply(t("open.folder_exists", { name }), sendOptions);
      return;
    }

    logger.error("[Bot] Error creating folder from open menu:", error);
    await ctx.reply(t("open.folder_create_error"), sendOptions);
  }
}

function formatProjectTag(tag: string | undefined): string {
  return tag ?? t("open.tag_none");
}

function isValidTag(tag: string): boolean {
  return tag.length > 0 && Array.from(tag).length <= MAX_TAG_LENGTH && !/[\r\n]/.test(tag);
}

async function offerProjectTag(
  ctx: Context,
  project: { serverId?: string; worktree: string },
): Promise<void> {
  const scope = getScopeFromContext(ctx);
  await ctx.reply(
    t("open.tag_offer", {
      current: formatProjectTag(getProjectTag(project.serverId, project.worktree)),
    }),
    {
      reply_markup: new InlineKeyboard().text(t("open.tag_button"), CALLBACK_TAG_START),
      ...getThreadSendOptions(scope?.threadId ?? null),
    },
  );
}

async function promptProjectTag(ctx: Context): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const project = getCurrentProject(scopeKey);
  const messageId = getCallbackMessageId(ctx);
  if (!project || messageId === null || !ctx.chat) {
    await ctx.answerCallbackQuery({ text: t("open.tag_expired"), show_alert: true });
    return;
  }

  const currentTag = getProjectTag(project.serverId, project.worktree);
  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "mixed",
      expiresInMs: OPEN_INPUT_EXPIRES_IN_MS,
      metadata: {
        stage: STAGE_TAG,
        serverId: project.serverId,
        worktree: project.worktree,
        projectName: project.name ?? pathToDisplayPath(project.worktree),
        messageId,
        chatId: ctx.chat.id,
      },
    },
    scopeKey,
  );

  const keyboard = new InlineKeyboard();
  if (currentTag) {
    keyboard.text(t("open.tag_remove"), CALLBACK_TAG_REMOVE).row();
  }
  keyboard.text(t("inline.button.cancel"), CALLBACK_TAG_CANCEL);

  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    t("open.tag_prompt", {
      project: project.name ?? pathToDisplayPath(project.worktree),
      current: formatProjectTag(currentTag),
    }),
    { reply_markup: keyboard },
  );
}

async function askTagScope(
  ctx: Context,
  scopeKey: string,
  metadata: Record<string, unknown>,
  tag: string,
): Promise<void> {
  const { messageId, chatId, projectName } = metadata;
  if (typeof messageId !== "number" || typeof chatId !== "number") {
    interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_CANCELLED, scopeKey);
    return;
  }

  interactionManager.transition(
    {
      expectedInput: "callback",
      metadata: { ...metadata, stage: STAGE_TAG_SCOPE, tag },
    },
    scopeKey,
  );

  const project = typeof projectName === "string" ? projectName : "";
  const text = tag
    ? t("open.tag_scope_prompt", { project, tag })
    : t("open.tag_scope_prompt_removed", { project });
  const keyboard = new InlineKeyboard()
    .text(t("open.tag_scope_new"), CALLBACK_TAG_SCOPE_NEW)
    .row()
    .text(t("open.tag_scope_all"), CALLBACK_TAG_SCOPE_ALL)
    .row()
    .text(t("inline.button.cancel"), CALLBACK_TAG_CANCEL);
  await ctx.api.editMessageText(chatId, messageId, text, { reply_markup: keyboard });
}

async function handleTagInput(ctx: Context, metadata: Record<string, unknown>): Promise<void> {
  const tag = (ctx.message?.text ?? "").trim();
  if (!isValidTag(tag)) {
    await ctx.reply(
      t("open.tag_invalid"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
    return;
  }

  await askTagScope(ctx, getScopeKeyFromContext(ctx), metadata, tag);
}

async function removeProjectTagRequest(ctx: Context): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.metadata.stage !== STAGE_TAG) {
    await ctx.answerCallbackQuery({ text: t("open.tag_expired"), show_alert: true });
    return;
  }

  await ctx.answerCallbackQuery();
  await askTagScope(ctx, scopeKey, state.metadata, "");
}

async function applyProjectTag(ctx: Context, applyToExisting: boolean): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  const { serverId, worktree, projectName, tag } = state?.metadata ?? {};
  if (
    state?.metadata.stage !== STAGE_TAG_SCOPE ||
    typeof worktree !== "string" ||
    typeof tag !== "string"
  ) {
    await ctx.answerCallbackQuery({ text: t("open.tag_expired"), show_alert: true });
    return;
  }

  const project = typeof projectName === "string" ? projectName : pathToDisplayPath(worktree);
  const resolvedServerId = typeof serverId === "string" ? serverId : undefined;
  const nextTag = tag || undefined;
  interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_COMPLETED, scopeKey);

  try {
    await ctx.answerCallbackQuery();
    const previousTag = getProjectTag(resolvedServerId, worktree);
    await setProjectTag(resolvedServerId, worktree, nextTag);

    if (!applyToExisting) {
      await ctx.editMessageText(
        nextTag
          ? t("open.tag_saved_new", { project, tag: nextTag })
          : t("open.tag_removed_new", { project }),
      );
      return;
    }

    const chatId = ctx.chat?.id;
    const messageId = getCallbackMessageId(ctx);
    await ctx.editMessageText(t("open.tag_progress", { project }));

    const reportResult = async (text: string): Promise<void> => {
      if (chatId === undefined || messageId === null) {
        return;
      }
      await ctx.api.editMessageText(chatId, messageId, text);
    };

    safeBackgroundTask({
      taskName: "open.retagProjectTopics",
      task: () =>
        retagProjectTopics(ctx.api, resolvedServerId ?? "default", worktree, previousTag, nextTag),
      onSuccess: async (result) => {
        const params = {
          project,
          tag: nextTag ?? "",
          updated: result.updated,
          failed: result.failed,
        };
        await reportResult(
          nextTag ? t("open.tag_saved_all", params) : t("open.tag_removed_all", params),
        );
      },
      onError: async () => {
        await reportResult(t("open.tag_error")).catch(() => {});
      },
    });
  } catch (error) {
    logger.error("[Bot] Error updating project tag:", error);
    await ctx.editMessageText(t("open.tag_error")).catch(() => {});
  }
}

async function cancelTagRequest(ctx: Context): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const stage = interactionManager.getSnapshot(scopeKey)?.metadata.stage;
  if (stage === STAGE_TAG || stage === STAGE_TAG_SCOPE) {
    interactionManager.clear(INTERACTION_CLEAR_REASON.OPEN_INPUT_CANCELLED, scopeKey);
  }

  await ctx.answerCallbackQuery({ text: t("inline.cancelled_callback") });
  await ctx.deleteMessage().catch(() => {});
}

export async function handleOpenTextInput(ctx: Context): Promise<boolean> {
  const state = interactionManager.getSnapshot(getScopeKeyFromContext(ctx));
  const stage = state?.metadata.stage;
  if (state?.kind !== "custom" || typeof stage !== "string" || !stage.startsWith("open:")) {
    return false;
  }

  try {
    if (stage === STAGE_FOLDER_NAME) {
      await handleFolderNameInput(ctx, state.metadata);
    } else if (stage === STAGE_TAG) {
      await handleTagInput(ctx, state.metadata);
    } else {
      return false;
    }
  } catch (error) {
    logger.error("[Bot] Error handling open text input:", error);
    interactionManager.clear(
      INTERACTION_CLEAR_REASON.MESSAGE_HANDLER_ERROR,
      getScopeKeyFromContext(ctx),
    );
    await ctx.reply(
      t("callback.processing_error"),
      getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
    );
  }

  return true;
}

async function handleStatelessOpenCallback(ctx: Context, data: string): Promise<boolean> {
  try {
    switch (data) {
      case CALLBACK_TAG_START:
        await promptProjectTag(ctx);
        return true;
      case CALLBACK_TAG_REMOVE:
        await removeProjectTagRequest(ctx);
        return true;
      case CALLBACK_TAG_SCOPE_NEW:
        await applyProjectTag(ctx, false);
        return true;
      case CALLBACK_TAG_SCOPE_ALL:
        await applyProjectTag(ctx, true);
        return true;
      case CALLBACK_TAG_CANCEL:
        await cancelTagRequest(ctx);
        return true;
      case CALLBACK_FOLDER_CANCEL:
        await cancelFolderName(ctx);
        return true;
      default:
        return false;
    }
  } catch (error) {
    logger.error("[Bot] Error handling open input callback:", error);
    await ctx.answerCallbackQuery({ text: t("callback.processing_error") }).catch(() => {});
    return true;
  }
}

async function showRoots(ctx: Context): Promise<void> {
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(t("open.select_root"), {
    reply_markup: appendInlineMenuCancelButton(buildRootsKeyboard(), "open"),
  });
}

async function navigateTo(ctx: Context, dirPath: string, page: number = 0): Promise<void> {
  const target = await getOpenTarget(ctx);
  const view = await renderBrowseView(dirPath, page, target);
  if ("error" in view) {
    await ctx.answerCallbackQuery({ text: view.error });
    return;
  }

  await ctx.answerCallbackQuery();
  await ctx.editMessageText(formatBrowseText(view.text, target.server), {
    reply_markup: appendInlineMenuCancelButton(view.keyboard, "open"),
  });
}

async function selectDirectory(ctx: Context, directory: string): Promise<void> {
  const displayPath = pathToDisplayPath(directory);
  const scope = getScopeFromContext(ctx);

  try {
    logger.info(`[Bot] Adding project directory: ${directory}`);

    // Answer first: the project lookup below can take longer than Telegram keeps the query valid.
    await ctx.answerCallbackQuery().catch((error) => {
      logger.warn("[Bot] Could not answer open select callback:", error);
    });

    await upsertSessionDirectory(directory, Date.now());
    const { client, serverId, server } = await getClientForScope(getScopeKeyFromContext(ctx));
    const projectInfo = await getProjectByWorktree(directory, client, serverId);
    const replyKeyboard = await switchToProject(
      ctx,
      { ...projectInfo, name: displayPath },
      "open_project_selected",
    );

    const isGeneral = scope?.context === SCOPE_CONTEXT.GROUP_GENERAL;
    const folderName = getProjectFolderName(displayPath || directory);
    const selectedText = isGeneral
      ? formatPinnedProjectSelection(folderName, directory)
      : t("open.selected", { project: displayPath });

    const sentMessage = await ctx.reply(
      `${selectedText}\n${formatServerLabel(server)}`,
      {
        reply_markup: replyKeyboard,
        ...getThreadSendOptions(scope?.threadId ?? null),
      },
    );

    if (isGeneral) {
      await pinProjectSelectionMessage(ctx, sentMessage?.message_id);
    }

    await ctx.deleteMessage();
    clearOpenPathIndex();
    await offerProjectTag(ctx, projectInfo);
  } catch (error) {
    logger.error("[Bot] Error selecting directory:", error);
    await ctx.reply(t("open.select_error"), getThreadSendOptions(scope?.threadId ?? null));
  }
}

export async function openCommand(ctx: CommandContext<Context>): Promise<void> {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const lockState = getProjectLockState(ctx, scopeKey);
    if (lockState.locked) {
      const message =
        lockState.messageKey === BOT_I18N_KEY.PROJECTS_LOCKED_GROUP_PROJECT
          ? t(BOT_I18N_KEY.PROJECTS_LOCKED_GROUP_PROJECT, {
              project: lockState.projectName ?? t("pinned.unknown"),
            })
          : t(BOT_I18N_KEY.PROJECTS_LOCKED_TOPIC_SCOPE);
      await ctx.reply(message, getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null));
      return;
    }

    clearOpenPathIndex();

    const roots = getBrowserRoots();
    const initialPath = roots[0];

    if (!initialPath) {
      await ctx.reply(t("open.open_error"));
      return;
    }

    const target = await getOpenTarget(ctx);
    const view = await renderBrowseView(initialPath, 0, target);
    if ("error" in view) {
      await ctx.reply(t("open.scan_error", { error: view.error }));
      return;
    }

    await replyWithInlineMenu(ctx, {
      menuKind: "open",
      text: formatBrowseText(view.text, target.server),
      keyboard: view.keyboard,
    });
  } catch (error) {
    logger.error("[Bot] Error opening directory browser:", error);
    await ctx.reply(t("open.open_error"));
  }
}

export async function handleOpenCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  if (await handleStatelessOpenCallback(ctx, data)) {
    return true;
  }

  const isActiveMenu = await ensureActiveInlineMenu(ctx, "open");
  if (!isActiveMenu) {
    return true;
  }

  try {
    if (data === CALLBACK_ROOTS) {
      await showRoots(ctx);
      return true;
    }

    const createPath = decodePathFromCallback(CALLBACK_CREATE_PREFIX, data);
    if (createPath !== null) {
      await promptFolderName(ctx, createPath);
      return true;
    }

    const navPath = decodePathFromCallback(CALLBACK_NAV_PREFIX, data);
    if (navPath !== null) {
      if (!isWithinAllowedRoot(navPath)) {
        await ctx.answerCallbackQuery({ text: t("open.access_denied") });
        return true;
      }

      await navigateTo(ctx, navPath);
      return true;
    }

    const pageInfo = decodePaginationCallback(data);
    if (pageInfo !== null) {
      if (!isWithinAllowedRoot(pageInfo.path)) {
        await ctx.answerCallbackQuery({ text: t("open.access_denied") });
        return true;
      }

      await navigateTo(ctx, pageInfo.path, pageInfo.page);
      return true;
    }

    const selectPath = decodePathFromCallback(CALLBACK_SELECT_PREFIX, data);
    if (selectPath !== null) {
      if (!isWithinAllowedRoot(selectPath)) {
        await ctx.answerCallbackQuery({ text: t("open.access_denied") });
        return true;
      }

      await selectDirectory(ctx, selectPath);
      return true;
    }

    return false;
  } catch (error) {
    logger.error("[Bot] Error handling open callback:", error);
    await ctx.answerCallbackQuery({ text: t("callback.processing_error") });
    return true;
  }
}
