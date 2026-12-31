import type { Context } from "grammy";
import { config } from "../../config.js";
import {
  processUserPrompt,
  type ProcessPromptDeps,
  type ProcessPromptOptions,
} from "./prompt.js";
import {
  downloadTelegramFile,
  toDataUri,
  isTextMimeType,
  isFileSizeAllowed,
} from "../utils/file-download.js";
import { getModelCapabilities, supportsInput } from "../../model/capabilities.js";
import { getStoredModel } from "../../model/manager.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import type { OpenCodeModelCapabilities } from "../../opencode/models.js";

type FilePartInput = { mime: string; filename?: string; url: string };
import { getScopeKeyFromContext } from "../scope.js";
import { getClientForScope, type OpenCodeClient } from "../../server/client-scope.js";
import {
  getUploadSourceFromMessage,
  handleFileUpload,
  isRemoteProjectServer,
  shouldSkipDocumentUpload,
} from "./file-upload.js";
import { getCurrentProject } from "../../settings/manager.js";
import {
  saveUploadedFile,
  type SaveUploadedFileInput,
  type SavedUpload,
} from "../utils/upload-storage.js";

export interface DocumentHandlerDeps extends ProcessPromptDeps {
  saveUpload?: (input: SaveUploadedFileInput) => Promise<SavedUpload>;
  downloadFile?: (
    api: Context["api"],
    fileId: string,
  ) => Promise<{ buffer: Buffer; filePath: string }>;
  getModelCapabilities?: (
    providerId: string,
    modelId: string,
    client?: OpenCodeClient,
  ) => Promise<OpenCodeModelCapabilities | null>;
  getStoredModel?: (scopeKey: string) => { providerID: string; modelID: string };
  processPrompt?: (
    ctx: Context,
    text: string,
    deps: ProcessPromptDeps,
    fileParts?: FilePartInput[],
    options?: ProcessPromptOptions,
  ) => Promise<boolean>;
}

async function handleUpload(
  ctx: Context,
  caption: string,
  deps: DocumentHandlerDeps,
): Promise<void> {
  const source = getUploadSourceFromMessage(ctx);
  if (!source) {
    return;
  }
  await handleFileUpload(ctx, source, caption, deps);
}

/**
 * Inlined text files used to leave no copy on disk, so the agent could not find the file later.
 * Only bot storage mode keeps a copy: project mode would put possibly secret content into the repository.
 * Never throws: any problem returns null and the file is still inlined into the prompt.
 */
async function saveInlineTextCopy(
  ctx: Context,
  buffer: Buffer,
  originalName: string,
  deps: DocumentHandlerDeps,
): Promise<SavedUpload | null> {
  if (config.files.uploadStorage !== "bot") {
    return null;
  }

  try {
    const project = getCurrentProject(getScopeKeyFromContext(ctx));
    if (!project || project.worktree.trim() === "") {
      return null;
    }

    if (await isRemoteProjectServer(project.serverId)) {
      return null;
    }

    const save = deps.saveUpload ?? saveUploadedFile;
    return await save({ projectDirectory: project.worktree, buffer, originalName });
  } catch (err) {
    logger.warn(`[Document] Could not save a copy of ${originalName}:`, err);
    return null;
  }
}

export async function handleDocumentMessage(
  ctx: Context,
  deps: DocumentHandlerDeps,
): Promise<void> {
  const downloadFile = deps.downloadFile ?? downloadTelegramFile;
  const getCapabilities = deps.getModelCapabilities ?? getModelCapabilities;
  const getStored = deps.getStoredModel ?? getStoredModel;
  const processPrompt = deps.processPrompt ?? processUserPrompt;

  const doc = ctx.message?.document;
  if (!doc || shouldSkipDocumentUpload(ctx)) {
    return;
  }

  const caption = ctx.message.caption || "";
  const mimeType = doc.mime_type || "";
  const filename = doc.file_name || "document";

  try {
    if (isTextMimeType(mimeType)) {
      if (!isFileSizeAllowed(doc.file_size, config.files.maxFileSizeKb)) {
        logger.info(
          `[Document] Text file too large to inline: ${filename} (${doc.file_size} bytes > ${config.files.maxFileSizeKb}KB), uploading instead`,
        );
        await handleUpload(ctx, caption, deps);
        return;
      }

      await ctx.reply(t("bot.file_downloading"));
      const downloadedFile = await downloadFile(ctx.api, doc.file_id);

      const textContent = downloadedFile.buffer.toString("utf-8");

      const saved = await saveInlineTextCopy(ctx, downloadedFile.buffer, filename, deps);
      const savedLine = saved ? `Saved at: ${saved.absolutePath}\n` : "";
      const promptWithFile = `--- Content of ${filename} ---\n${savedLine}${textContent}\n--- End of file ---\n\n${caption}`;

      logger.info(
        `[Document] Sending text file (${downloadedFile.buffer.length} bytes, ${filename}) as prompt`,
      );

      await processPrompt(ctx, promptWithFile, deps);
      return;
    }

    if (mimeType === "application/pdf") {
      const scopeKey = getScopeKeyFromContext(ctx);
      const storedModel = getStored(scopeKey);
      const { client } = await getClientForScope(scopeKey);
      const capabilities = await getCapabilities(storedModel.providerID, storedModel.modelID, client);
      const fallbackModel = config.pdf.fallbackModel;
      let pdfModelOverride: ProcessPromptOptions["modelOverride"];

      if (!supportsInput(capabilities, "pdf")) {
        logger.warn(
          `[Document] Model ${storedModel.providerID}/${storedModel.modelID} doesn't support PDF input`,
        );

        const fallbackCapabilities = fallbackModel
          ? await getCapabilities(fallbackModel.providerID, fallbackModel.modelID, client)
          : null;

        if (fallbackModel && supportsInput(fallbackCapabilities, "pdf")) {
          pdfModelOverride = fallbackModel;
        } else {
          await ctx.reply(t("bot.model_no_pdf"));

          if (caption.trim().length > 0) {
            await processPrompt(ctx, caption, deps);
          }
          return;
        }
      }

      await ctx.reply(t("bot.file_downloading"));
      const downloadedFile = await downloadFile(ctx.api, doc.file_id);

      const dataUri = toDataUri(downloadedFile.buffer, mimeType);

      const filePart: FilePartInput = {
        mime: mimeType,
        filename: filename,
        url: dataUri,
      };

      logger.info(
        `[Document] Sending PDF (${downloadedFile.buffer.length} bytes, ${filename}) with prompt`,
      );

      if (pdfModelOverride) {
        logger.info(
          `[Document] Reading PDF with fallback model ${pdfModelOverride.providerID}/${pdfModelOverride.modelID} for this prompt only`,
        );
        const submitted = await processPrompt(ctx, caption, deps, [filePart], {
          modelOverride: pdfModelOverride,
        });
        if (submitted) {
          await ctx.reply(
            t("bot.pdf_model_fallback", {
              model: `${pdfModelOverride.providerID}/${pdfModelOverride.modelID}`,
            }),
          );
        }
        return;
      }

      await processPrompt(ctx, caption, deps, [filePart]);
      return;
    }

    await handleUpload(ctx, caption, deps);
  } catch (err) {
    logger.error("[Document] Error handling document message:", err);
    await ctx.reply(t("bot.file_download_error"));
  }
}
