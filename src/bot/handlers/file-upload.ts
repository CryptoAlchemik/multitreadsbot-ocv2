import type { Context } from "grammy";
import { getCurrentProject } from "../../settings/manager.js";
import { getScopeKeyFromContext } from "../scope.js";
import {
  downloadTelegramFile,
  formatFileSize,
  MAX_FILE_SIZE_BYTES,
  type DownloadedFile,
} from "../utils/file-download.js";
import { saveUploadedFile } from "../utils/upload-storage.js";
import { processUserPrompt, projectDirectoryExists, type ProcessPromptDeps } from "./prompt.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

const NO_CAPTION_LINE =
  "No message was attached; ask the user what to do with the file if unclear.";
const BYTES_PER_MB = 1024 * 1024;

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

export function buildUploadPrompt(input: UploadPromptInput): string {
  const header = `[Telegram upload] The user sent a file: ${input.originalName} (${input.mime}, ${formatFileSize(input.size)}). Saved at: ${input.absolutePath}`;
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
 * Saves a Telegram file into the current project's upload folder and sends the agent its path.
 * Never throws: failures are logged and reported to the user.
 */
export async function handleFileUpload(
  ctx: Context,
  source: UploadSource,
  caption: string,
  deps: FileUploadDeps,
): Promise<void> {
  const downloadFile = deps.downloadFile ?? downloadTelegramFile;
  const processPrompt = deps.processPrompt ?? processUserPrompt;
  const scopeKey = getScopeKeyFromContext(ctx);
  const project = getCurrentProject(scopeKey);

  if (!project || !(await projectDirectoryExists(project.worktree))) {
    await ctx.reply(t("bot.upload_no_project"));
    return;
  }

  if (source.fileSize && source.fileSize > MAX_FILE_SIZE_BYTES) {
    await ctx.reply(
      t("bot.upload_too_large", { maxSizeMb: String(MAX_FILE_SIZE_BYTES / BYTES_PER_MB) }),
    );
    return;
  }

  try {
    await ctx.reply(t("bot.upload_saving", { name: source.fileName }));
    const downloaded = await downloadFile(ctx.api, source.fileId);
    const saved = await saveUploadedFile({
      projectDirectory: project.worktree,
      buffer: downloaded.buffer,
      originalName: source.fileName,
    });

    logger.info(
      `[Upload] Saved ${source.fileName} (${saved.size} bytes) to ${saved.relativePath} for scope ${scopeKey}`,
    );

    await ctx.reply(t("bot.upload_saved", { path: saved.relativePath }));
    await processPrompt(
      ctx,
      buildUploadPrompt({
        absolutePath: saved.absolutePath,
        mime: source.mimeType,
        size: saved.size,
        originalName: source.fileName,
        caption,
      }),
      deps,
    );
  } catch (err) {
    logger.error(`[Upload] Failed to handle ${source.fileName} for scope ${scopeKey}:`, err);
    await ctx.reply(t("bot.upload_error"));
  }
}
