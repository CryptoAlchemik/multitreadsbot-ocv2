import fs from "node:fs/promises";
import path from "node:path";
import type { Context } from "grammy";
import { config } from "../config.js";
import { MAX_FILE_SIZE_BYTES } from "../bot/utils/file-download.js";
import { downloadTelegramFileByUrl } from "../bot/utils/telegram-download.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { getCurrentSession, setCurrentSession } from "../session/manager.js";
import { getClientForServer } from "../server/client-scope.js";
import { updateTopicBindingNameBySessionId } from "../topic/manager.js";
import { getBookFromContext, isBookTopicContext } from "./topic.js";
import { saveBook, getBookDataDir, type StoredBookState } from "./progress.js";
import { detectBookFormat, parseBook } from "./parse/index.js";
import { formatToc, splitTocForMessages } from "./toc.js";
import type { ParsedBook } from "./types.js";
import { sendBookMenu } from "./menu.js";
import { buildArtifacts, writeArtifacts } from "./artifacts.js";
import { sanitizeSourceFileName, titleFromFileName } from "./text-utils.js";
import { buildTopicName } from "./topic-name.js";
import { formatBookError } from "./error-format.js";
import { BookSynthesisError } from "./synth-validate.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

const BUSY_HINT_THROTTLE_MS = 30_000;
const lastBusyHintTime = new Map<string, number>();

export async function handleBookTopicMessage(ctx: Context): Promise<boolean> {
  if (!isBookTopicContext(ctx)) return false;

  const book = getBookFromContext(ctx);
  if (!book) return false;

  if (book.status === "configuring" && !book.menuMessageId && book.chapters.length > 0) {
    await resendBookMenu(ctx, book);
    return true;
  }

  if (book.status && book.status !== "awaiting_file") {
    const now = Date.now();
    const lastHint = lastBusyHintTime.get(book.id) ?? 0;
    if (now - lastHint >= BUSY_HINT_THROTTLE_MS) {
      lastBusyHintTime.set(book.id, now);
      await ctx
        .reply(t("book.busy_hint"), { message_thread_id: book.threadId })
        .catch(() => {});
    }
    return true; // Consume message so OpenCode does not treat it as a prompt
  }

  const doc = ctx.message?.document;
  if (!doc) {
    await ctx.reply(t("book.expecting_document"), {
      message_thread_id: book.threadId,
    });
    return true;
  }

  if (doc.file_size !== undefined && doc.file_size > MAX_FILE_SIZE_BYTES) {
    const size = (doc.file_size / (1024 * 1024)).toFixed(1);
    await ctx.reply(t("book.file_too_large", { size }), {
      message_thread_id: book.threadId,
    });
    return true;
  }

  const format = detectBookFormat(doc.file_name ?? "", doc.mime_type);
  if (!format) {
    await ctx.reply(t("book.unsupported_format"), {
      message_thread_id: book.threadId,
    });
    return true;
  }

  await processBookUpload(ctx, book, doc, format);
  return true;
}

/** A configuring book without a menu message has dead buttons; send the menu again. */
async function resendBookMenu(ctx: Context, book: StoredBookState): Promise<void> {
  try {
    await sendBookMenu(ctx, book);
  } catch (err: unknown) {
    logger.error(`[BookIntake] Failed to re-send the menu: bookId=${book.id}`, err);
    await ctx
      .reply(t("book.error_generic", { error: formatBookError(t, err) }), {
        message_thread_id: book.threadId,
      })
      .catch(() => {});
  }
}

async function processBookUpload(
  ctx: Context,
  book: StoredBookState,
  doc: NonNullable<NonNullable<Context["message"]>["document"]>,
  format: "epub" | "fb2" | "txt" | "pdf" | "markdown",
): Promise<void> {
  const statusMsg = await ctx.reply(t("book.parsing"), {
    message_thread_id: book.threadId,
  });
  const rename = createTopicRenamer(ctx, book);
  await rename(buildTopicName(titleFromFileName(doc.file_name ?? "")));

  try {
    const buffer = await downloadUploadedBook(ctx, doc.file_id);

    const safeName = sanitizeSourceFileName(doc.file_name, format);
    const parsed = await parseBook(buffer, safeName);
    await ctx.api.deleteMessage(book.chatId, statusMsg.message_id).catch(() => {});

    await storeParsedBook(book, safeName, buffer, parsed.chapters);
    if (parsed.figureBlocks?.length) await writeArtifacts(getBookDataDir(book.id), buildArtifacts(parsed.figureBlocks, parsed.chapters));

    await rename(buildTopicName(parsed.title, parsed.author));
    await sendTableOfContents(ctx, book, parsed);

    book.title = parsed.title;
    book.format = parsed.format;
    book.chapters = parsed.chapters.map((c) => ({
      index: c.index,
      title: c.title,
      charCount: c.text.length,
      status: "pending",
    }));
    book.nextChapterIndex = 0;
    book.status = "configuring";
    saveBook(book);

    await sendBookMenu(ctx, book);
  } catch (err: unknown) {
    logger.error("[BookIntake] Failed to parse uploaded book", err);
    const msg = t("book.error_generic", { error: formatBookError(t, err) });

    await ctx.api
      .editMessageText(book.chatId, statusMsg.message_id, msg)
      .catch(() => ctx.reply(msg, { message_thread_id: book.threadId }));
  }
}

async function downloadUploadedBook(ctx: Context, fileId: string): Promise<Buffer> {
  try {
    const file = await ctx.api.getFile(fileId);
    if (!file.file_path) throw new Error("File path unavailable from Telegram");
    const url = `https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`;
    return await downloadTelegramFileByUrl(url);
  } catch (err) {
    throw new BookSynthesisError("Book file download failed", "DOWNLOAD_FAILED", undefined, err);
  }
}

async function storeParsedBook(
  book: StoredBookState,
  fileName: string,
  buffer: Buffer,
  chapters: Array<{ index: number; text: string }>,
): Promise<void> {
  const dir = getBookDataDir(book.id);
  const chaptersDir = path.join(dir, "chapters");
  await fs.mkdir(chaptersDir, { recursive: true });

  const safeName = sanitizeSourceFileName(fileName, book.format ?? "txt");
  const resolvedDir = path.resolve(dir);
  const sourcePath = path.resolve(dir, safeName);
  if (sourcePath !== resolvedDir && !sourcePath.startsWith(resolvedDir + path.sep)) {
    throw new Error("Invalid destination path");
  }
  await fs.writeFile(sourcePath, buffer);
  book.sourcePath = sourcePath;

  for (const c of chapters) {
    await fs.writeFile(path.join(chaptersDir, `chapter-${c.index}.txt`), c.text, "utf8");
  }
}

/**
 * Renames the topic and the bound OpenCode session to the same name. Returns a
 * TOPIC_RENAME error when Telegram rejects the topic edit (TOPIC_NOT_MODIFIED is ignored).
 */
async function applyTopicName(
  ctx: Context,
  book: StoredBookState,
  name: string,
): Promise<BookSynthesisError | undefined> {
  let topicError: BookSynthesisError | undefined;
  try {
    await ctx.api.editForumTopic(book.chatId, book.threadId, { name });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("TOPIC_NOT_MODIFIED")) {
      logger.warn("[BookIntake] Failed to edit forum topic title", err);
      topicError = new BookSynthesisError("Forum topic rename failed", "TOPIC_RENAME", undefined, err);
    }
  }

  if (book.sessionId) {
    try {
      const serverId = book.serverId ?? "default";
      const { client } = await getClientForServer(serverId);
      await client.session.update({ sessionID: book.sessionId, title: name });
      updateTopicBindingNameBySessionId(serverId, book.sessionId, name);
      const topicScopeKey = createScopeKeyFromParams({
        chatId: book.chatId,
        threadId: book.threadId,
        context: SCOPE_CONTEXT.GROUP_TOPIC,
      });
      const current = getCurrentSession(topicScopeKey);
      if (current) {
        setCurrentSession({ ...current, title: name }, topicScopeKey);
      }
    } catch (err) {
      logger.warn("[BookIntake] Failed to update session title in OpenCode", err);
    }
  }
  return topicError;
}

/** Renames the topic for one upload; a failed rename is reported in the topic once. */
function createTopicRenamer(ctx: Context, book: StoredBookState): (name: string) => Promise<void> {
  let noticeSent = false;
  return async (name) => {
    const failure = await applyTopicName(ctx, book, name);
    if (!failure || noticeSent) return;
    noticeSent = true;
    await ctx
      .reply(t("book.error_generic", { error: formatBookError(t, failure) }), {
        message_thread_id: book.threadId,
      })
      .catch(() => {});
  };
}

async function sendTableOfContents(
  ctx: Context,
  book: StoredBookState,
  parsed: ParsedBook,
): Promise<void> {
  if (parsed.hasToc) {
    const formatted = formatToc(parsed);
    const parts = splitTocForMessages(formatted);
    await ctx.reply(t("book.toc_header"), {
      message_thread_id: book.threadId,
      parse_mode: "HTML",
    });
    for (const part of parts) {
      await ctx.reply(part, { message_thread_id: book.threadId });
    }
  } else {
    await ctx.reply(t("book.no_toc_split", { count: parsed.chapters.length }), {
      message_thread_id: book.threadId,
    });
  }
}
