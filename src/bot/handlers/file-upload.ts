import type { Context } from "grammy";
import { getCurrentProject } from "../../settings/manager.js";
import { loadServerRegistry } from "../../server/registry.js";
import { isRemoteServer } from "../../server-monitor/runtime.js";
import {
  getScopeFromContext,
  getScopeKeyFromContext,
  getThreadSendOptions,
  SCOPE_CONTEXT,
} from "../scope.js";
import {
  downloadTelegramFile,
  formatFileSize,
  MAX_FILE_SIZE_BYTES,
  type DownloadedFile,
} from "../utils/file-download.js";
import { saveUploadedFile, type SavedUpload } from "../utils/upload-storage.js";
import { processUserPrompt, projectDirectoryExists, type ProcessPromptDeps } from "./prompt.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

const NO_CAPTION_LINE =
  "No message was attached; ask the user what to do with the file if unclear.";
const BYTES_PER_MB = 1024 * 1024;
const TELEGRAM_FILE_TOO_BIG_MESSAGE = "file is too big";
// Matches the topic-prompt check in prompt.ts: worktree topics use a "<project>:<worktree>" id.
const WORKTREE_PROJECT_ID_SEPARATOR = ":";

export interface UploadSource {
  fileId: string;
  fileName: string;
  mimeType: string;
  fileSize?: number;
}

export interface FileUploadDeps extends ProcessPromptDeps {
  downloadFile?: (api: Context["api"], fileId: string) => Promise<DownloadedFile>;
  processPrompt?: (ctx: Context, text: string, deps: ProcessPromptDeps) => Promise<boolean>;
}

export interface UploadPromptInput {
  absolutePath: string;
  mime: string;
  size: number;
  originalName: string;
  caption: string;
}

function stripControlCharacters(value: string): string {
  return value.replace(/\p{Cc}/gu, "");
}

export function buildUploadPrompt(input: UploadPromptInput): string {
  const name = stripControlCharacters(input.originalName);
  const mime = stripControlCharacters(input.mime);
  const header = `[Telegram upload] The user sent a file: ${name} (${mime}, ${formatFileSize(input.size)}). Saved at: ${input.absolutePath}`;
  const caption = input.caption.trim();

  return `${header}\n${caption || NO_CAPTION_LINE}`;
}

export function getUploadSourceFromMessage(ctx: Context): UploadSource | null {
  const message = ctx.message;
  if (!message) {
    return null;
  }

  if (message.document) {
    const doc = message.document;
    return {
      fileId: doc.file_id,
      fileName: doc.file_name || "document",
      mimeType: doc.mime_type || "application/octet-stream",
      fileSize: doc.file_size,
    };
  }

  if (message.video) {
    const video = message.video;
    return {
      fileId: video.file_id,
      fileName: video.file_name || "video.mp4",
      mimeType: video.mime_type || "video/mp4",
      fileSize: video.file_size,
    };
  }

  if (message.animation) {
    const animation = message.animation;
    return {
      fileId: animation.file_id,
      fileName: animation.file_name || "animation.mp4",
      mimeType: animation.mime_type || "video/mp4",
      fileSize: animation.file_size,
    };
  }

  if (message.video_note) {
    const videoNote = message.video_note;
    return {
      fileId: videoNote.file_id,
      fileName: "video_note.mp4",
      mimeType: "video/mp4",
      fileSize: videoNote.file_size,
    };
  }

  if (message.audio) {
    const audio = message.audio;
    const extension = audio.mime_type?.split("/")[1] ?? "mp3";
    return {
      fileId: audio.file_id,
      fileName: audio.file_name || `audio.${extension}`,
      mimeType: audio.mime_type || "audio/mpeg",
      fileSize: audio.file_size,
    };
  }

  return null;
}

/**
 * Animations are also sent as documents by Telegram. The document handler must skip them,
 * since "message:animation" already handles them, otherwise one upload is processed twice.
 */
export function shouldSkipDocumentUpload(ctx: Context): boolean {
  return ctx.message?.animation !== undefined;
}

export async function isRemoteProjectServer(serverId: string | undefined): Promise<boolean> {
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId ?? registry.getDefaultServer().id);
  return isRemoteServer(server);
}

function isTelegramFileTooBigError(err: unknown): boolean {
  return err instanceof Error && err.message.toLowerCase().includes(TELEGRAM_FILE_TOO_BIG_MESSAGE);
}

function tooLargeMessage(): string {
  return t("bot.upload_too_large", { maxSizeMb: String(MAX_FILE_SIZE_BYTES / BYTES_PER_MB) });
}

/**
 * Saves a Telegram file into the upload storage (see TELEGRAM_UPLOAD_STORAGE) and sends the agent its path.
 * Never throws: every failure is logged and answered with a user-facing message.
 */
export async function handleFileUpload(
  ctx: Context,
  source: UploadSource,
  caption: string,
  deps: FileUploadDeps,
): Promise<void> {
  try {
    await runUpload(ctx, source, caption, deps);
  } catch (err) {
    logger.error(`[Upload] Failed to handle ${source.fileName}:`, err);
    await replySafely(ctx, t("bot.upload_error"));
  }
}

async function runUpload(
  ctx: Context,
  source: UploadSource,
  caption: string,
  deps: FileUploadDeps,
): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const project = getCurrentProject(scopeKey);
  if (!project) {
    await ctx.reply(t("bot.upload_no_project"));
    return;
  }

  if (project.worktree.trim() === "") {
    throw new Error(`Project ${project.id} has an empty worktree directory`);
  }

  if (!(await projectDirectoryExists(project.worktree))) {
    await replyMissingProject(ctx, project.id, project.worktree);
    return;
  }

  if (await isRemoteProjectServer(project.serverId)) {
    await ctx.reply(t("bot.upload_remote_unsupported"));
    return;
  }

  if (source.fileSize && source.fileSize > MAX_FILE_SIZE_BYTES) {
    await ctx.reply(tooLargeMessage());
    return;
  }

  await ctx.reply(t("bot.upload_saving", { name: source.fileName }));
  const saved = await saveDownloadedFile(ctx, source, project.worktree, deps);
  if (!saved) {
    return;
  }

  logger.info(
    `[Upload] Saved ${source.fileName} (${saved.size} bytes) to ${saved.relativePath} for scope ${scopeKey}`,
  );
  await ctx.reply(t("bot.upload_saved", { path: saved.relativePath }));

  await sendPathToAgent(ctx, saved, source, caption, deps);
}

/** Worktree topics whose worktree is gone get the same message as prompt.ts; others get no-project. */
async function replyMissingProject(
  ctx: Context,
  projectId: string,
  worktree: string,
): Promise<void> {
  const scope = getScopeFromContext(ctx);
  const isWorktreeTopic = projectId.includes(WORKTREE_PROJECT_ID_SEPARATOR);

  if (scope?.context === SCOPE_CONTEXT.GROUP_TOPIC && isWorktreeTopic) {
    await ctx.reply(t("topic.worktree_missing"), getThreadSendOptions(scope.threadId));
    return;
  }

  logger.warn(`[Upload] Project directory is missing: ${worktree}`);
  await ctx.reply(t("bot.upload_no_project"));
}

/**
 * Downloads and saves the file. Returns null when it already replied to the user.
 * Telegram's "file is too big" error on download becomes the size message.
 */
async function saveDownloadedFile(
  ctx: Context,
  source: UploadSource,
  projectDirectory: string,
  deps: FileUploadDeps,
): Promise<SavedUpload | null> {
  const downloadFile = deps.downloadFile ?? downloadTelegramFile;

  let downloaded: DownloadedFile;
  try {
    downloaded = await downloadFile(ctx.api, source.fileId);
  } catch (err) {
    if (isTelegramFileTooBigError(err)) {
      await ctx.reply(tooLargeMessage());
      return null;
    }
    throw err;
  }

  return saveUploadedFile({
    projectDirectory,
    buffer: downloaded.buffer,
    originalName: source.fileName,
  });
}

/** Prompt failures do not undo the save: the user already has the path from upload_saved. */
async function sendPathToAgent(
  ctx: Context,
  saved: SavedUpload,
  source: UploadSource,
  caption: string,
  deps: FileUploadDeps,
): Promise<void> {
  const processPrompt = deps.processPrompt ?? processUserPrompt;
  const prompt = buildUploadPrompt({
    absolutePath: saved.absolutePath,
    mime: source.mimeType,
    size: saved.size,
    originalName: source.fileName,
    caption,
  });

  try {
    const submitted = await processPrompt(ctx, prompt, deps);
    if (!submitted) {
      logger.info(`[Upload] Prompt for ${saved.relativePath} was not submitted; file stays saved`);
    }
  } catch (err) {
    logger.error(`[Upload] Failed to send ${saved.relativePath} to the agent:`, err);
    await replySafely(ctx, t("bot.upload_prompt_error", { path: saved.relativePath }));
  }
}

async function replySafely(ctx: Context, text: string): Promise<void> {
  try {
    await ctx.reply(text);
  } catch (err) {
    logger.error("[Upload] Failed to send upload reply:", err);
  }
}
