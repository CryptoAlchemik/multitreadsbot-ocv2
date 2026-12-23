import type { Context, NextFunction } from "grammy";
import type { Message } from "grammy/types";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { renderAssistantFinalPartsSafe } from "../bot/utils/assistant-rendering.js";
import { sendBotRenderedPart } from "../bot/utils/telegram-text.js";
import {
  canUseAsk,
  getAskAccessMode,
  getAskModel,
  isAskAdmin,
  isAskChatAllowed,
  isMainAdmin,
} from "./access.js";
import { buildAskMessages, composeAskUserContent, parseAskText } from "./context.js";
import { askCompletion, listAskModels } from "./llm.js";
import { DEFAULT_ASK_TASK, loadAskSystemPrompt } from "./prompt.js";
import { downloadTelegramFile } from "../bot/utils/file-download.js";
import { getAskStore, type AskImage, type AskNode } from "./store.js";

const HOUR_MS = 3_600_000;
const userRequests = new Map<number, number[]>();
let running = 0;

function takeRateSlot(userId: number, now = Date.now()): boolean {
  const recent = (userRequests.get(userId) ?? []).filter((at) => now - at < HOUR_MS);
  if (recent.length >= config.ask.userRatePerHour) {
    userRequests.set(userId, recent);
    return false;
  }
  recent.push(now);
  userRequests.set(userId, recent);
  return true;
}

export function resetAskRuntimeForTests(): void {
  userRequests.clear();
  running = 0;
}

function threadOptions(message: Message): { message_thread_id?: number } {
  return message.is_topic_message && message.message_thread_id !== undefined
    ? { message_thread_id: message.message_thread_id }
    : {};
}

async function say(ctx: Context, message: Message, text: string): Promise<void> {
  await ctx
    .reply(text, {
      ...threadOptions(message),
      reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
    })
    .catch((error: unknown) => logger.warn("[Ask] Cannot send reply", error));
}

function displayName(user: { first_name?: string; username?: string } | undefined): string {
  return user?.first_name || user?.username || "user";
}

function quotedFrom(reply: Message | undefined): { author: string; text: string } | undefined {
  if (!reply || reply.forum_topic_created) {
    return undefined;
  }
  const text = (reply.text ?? reply.caption ?? "").trim();
  if (!text && !imageSource(reply)) {
    return undefined;
  }
  const author = reply.sender_chat?.title ?? displayName(reply.from);
  return { author, text: text.slice(0, config.ask.maxInputChars) || "(image)" };
}

function imageSource(
  message: Message | undefined,
): { fileId: string; mime: string; size?: number } | undefined {
  if (!message) {
    return undefined;
  }
  const photo = message.photo?.at(-1);
  if (photo) {
    return { fileId: photo.file_id, mime: "image/jpeg", size: photo.file_size };
  }
  const doc = message.document;
  if (doc?.mime_type && /^image\/(jpeg|png|webp|gif)$/.test(doc.mime_type)) {
    return { fileId: doc.file_id, mime: doc.mime_type, size: doc.file_size };
  }
  return undefined;
}

/** Downloads images of the message and of the one it replies to; oversized or failed files are skipped. */
async function collectImages(ctx: Context, messages: (Message | undefined)[]): Promise<AskImage[]> {
  const images: AskImage[] = [];
  for (const source of messages.map(imageSource)) {
    if (!source || images.length >= config.ask.maxImages) {
      continue;
    }
    if (source.size && source.size > config.ask.maxImageBytes) {
      logger.warn(`[Ask] Image skipped: ${source.size} bytes exceeds ASK_IMAGE_MAX_BYTES`);
      continue;
    }
    try {
      const file = await downloadTelegramFile(ctx.api, source.fileId);
      if (file.buffer.length <= config.ask.maxImageBytes) {
        images.push({ mime: source.mime, data: file.buffer });
      }
    } catch (error) {
      logger.warn("[Ask] Image download failed", error);
    }
  }
  return images;
}

function parseTargetUserId(message: Message, arg: string | undefined): number | null {
  const replied = message.reply_to_message?.from;
  if (replied && !replied.is_bot && !arg) {
    return replied.id;
  }
  const id = Number.parseInt(arg ?? "", 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function handleAdminCommand(
  ctx: Context,
  message: Message,
  userId: number,
  args: string,
): Promise<boolean> {
  const [sub, arg] = args.split(/\s+/);
  const store = getAskStore();
  const name = sub?.toLowerCase();

  if (name === "model") {
    if (!arg) {
      let models: string[] = [];
      try {
        models = await listAskModels();
      } catch (error) {
        logger.warn("[Ask] Model list unavailable", error);
      }
      await say(
        ctx,
        message,
        t("ask.model.current", { model: getAskModel(), models: models.join("\n") || "-" }),
      );
      return true;
    }
    if (!isAskAdmin(userId)) {
      await say(ctx, message, t("ask.admin_only"));
      return true;
    }
    if (arg === "reset") {
      store.setSetting("model", null);
      await say(ctx, message, t("ask.model.changed", { model: config.ask.model }));
      return true;
    }
    try {
      if (!(await listAskModels()).includes(arg)) {
        await say(ctx, message, t("ask.model.invalid", { model: arg }));
        return true;
      }
    } catch (error) {
      logger.warn("[Ask] Cannot validate model", error);
      await say(ctx, message, t("ask.error"));
      return true;
    }
    store.setSetting("model", arg);
    logger.info(`[Ask] Model changed to ${arg} by user ${userId}`);
    await say(ctx, message, t("ask.model.changed", { model: arg }));
    return true;
  }

  if (name === "access" || name === "allow" || name === "deny" || name === "admin") {
    if (name === "admin" ? !isMainAdmin(userId) : !isAskAdmin(userId)) {
      await say(ctx, message, t("ask.admin_only"));
      return true;
    }
  }

  if (name === "access") {
    if (arg === "open" || arg === "allowed") {
      store.setSetting("access_mode", arg);
      await say(ctx, message, t("ask.access.changed", { mode: arg }));
    } else {
      await say(ctx, message, t("ask.access.current", { mode: getAskAccessMode() }));
    }
    return true;
  }

  if (name === "allow" || name === "deny") {
    const target = parseTargetUserId(message, arg);
    if (target === null) {
      await say(ctx, message, t("ask.usage_admin"));
      return true;
    }
    if (name === "allow") {
      store.addUser("ask_allowed_users", target, userId);
    } else {
      store.removeUser("ask_allowed_users", target);
    }
    await say(ctx, message, t("ask.user.updated", { action: name, userId: target }));
    return true;
  }

  if (name === "admin") {
    const action = arg?.toLowerCase();
    if (action === "list" || !action) {
      await say(
        ctx,
        message,
        t("ask.admin.list", {
          admins: [config.telegram.allowedUserId, ...store.listUsers("ask_admins")].join(", "),
        }),
      );
      return true;
    }
    const target = parseTargetUserId(message, args.split(/\s+/)[2]);
    if ((action !== "add" && action !== "remove") || target === null) {
      await say(ctx, message, t("ask.usage_admin"));
      return true;
    }
    if (action === "add") {
      store.addUser("ask_admins", target, userId);
    } else {
      store.removeUser("ask_admins", target);
    }
    await say(ctx, message, t("ask.user.updated", { action: `admin ${action}`, userId: target }));
    return true;
  }

  return false;
}

async function answer(
  ctx: Context,
  message: Message,
  userId: number,
  parent: AskNode | undefined,
  userContent: string,
  images: AskImage[],
): Promise<void> {
  const chatId = message.chat.id;
  const model = getAskModel();
  const store = getAskStore();
  const chain = parent ? store.getChain(parent.id, config.ask.maxContextNodes) : [];
  const messages = buildAskMessages(loadAskSystemPrompt(), chain, userContent, images);

  const typing = setInterval(() => {
    void ctx.api.sendChatAction(chatId, "typing", threadOptions(message)).catch(() => undefined);
  }, 4_000);
  void ctx.api.sendChatAction(chatId, "typing", threadOptions(message)).catch(() => undefined);

  try {
    const text = await askCompletion(model, messages);
    const parts = renderAssistantFinalPartsSafe(text);
    const messageIds: number[] = [];
    for (const [index, part] of parts.entries()) {
      const sent = await sendBotRenderedPart({
        api: ctx.api,
        chatId,
        part,
        options: {
          ...threadOptions(message),
          ...(index === 0
            ? {
                reply_parameters: {
                  message_id: message.message_id,
                  allow_sending_without_reply: true,
                },
              }
            : {}),
        },
      });
      messageIds.push(sent.message_id);
    }
    store.recordExchange({
      chatId,
      parentId: parent?.id ?? null,
      user: { content: userContent, authorId: userId, messageId: message.message_id, images },
      assistant: { content: text, model, messageIds },
    });
    logger.info(
      `[Ask] Answered chat=${chatId} user=${userId} model=${model} branch=${parent?.id ?? "root"}`,
    );
  } catch (error) {
    logger.error(`[Ask] Request failed chat=${chatId} user=${userId} model=${model}`, error);
    await say(ctx, message, t("ask.error"));
  } finally {
    clearInterval(typing);
    running -= 1;
  }
}

/**
 * Runs before the owner-only auth so every chat member can use /ask without a bound topic.
 * Handles "/ask ..." and plain replies to bot answers; everything else goes down the chain.
 */
export async function askMiddleware(ctx: Context, next: NextFunction): Promise<void> {
  const message = ctx.message;
  const text = message?.text ?? message?.caption;
  const userId = ctx.from?.id;
  if (!message || !text || userId === undefined || message.chat.id >= 0 || ctx.from?.is_bot) {
    await next();
    return;
  }

  const repliedMessage = message.reply_to_message;
  const parsed = parseAskText(text);
  const mention = /^\/ask@(\w+)/i.exec(text.trim())?.[1];
  if (mention && mention.toLowerCase() !== ctx.me.username?.toLowerCase()) {
    await next();
    return;
  }

  const repliedNode = repliedMessage
    ? getAskStore().findNodeByMessage(message.chat.id, repliedMessage.message_id)
    : undefined;
  const continuation = repliedNode?.role === "assistant" ? repliedNode : undefined;

  if (!parsed || (!parsed.isCommand && !continuation)) {
    await next();
    return;
  }

  if (!config.ask.enabled || !isAskChatAllowed(message.chat.id)) {
    await next();
    return;
  }

  if (!canUseAsk(userId, message.chat.id)) {
    if (parsed.isCommand) {
      await say(ctx, message, t("ask.no_access"));
    }
    return;
  }

  if (parsed.isCommand && (await handleAdminCommand(ctx, message, userId, parsed.args))) {
    return;
  }

  const images = await collectImages(ctx, [message, repliedMessage]);
  const userContent = composeAskUserContent({
    hasImages: images.length > 0,
    args: parsed.args.slice(0, config.ask.maxInputChars),
    quoted: quotedFrom(repliedMessage),
    defaultTask: DEFAULT_ASK_TASK,
    isContinuation: continuation !== undefined,
  });
  if (!userContent) {
    await say(ctx, message, t("ask.usage"));
    return;
  }

  if (!isAskAdmin(userId) && !takeRateSlot(userId)) {
    await say(ctx, message, t("ask.rate_limited"));
    return;
  }
  if (running >= config.ask.maxConcurrent) {
    await say(ctx, message, t("ask.busy"));
    return;
  }

  running += 1;
  // Not awaited: grammY handles updates one by one and a slow model must not block the bot.
  void answer(ctx, message, userId, continuation, userContent, images);
}
