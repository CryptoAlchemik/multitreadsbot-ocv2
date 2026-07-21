import { Context, InlineKeyboard } from "grammy";
import { t } from "../../i18n/index.js";
import type { ProtectedServerAction } from "../../server/policy.js";
import type { ServerConfig } from "../../server/types.js";
import { logger } from "../../utils/logger.js";
import { getScopeKeyFromContext } from "../scope.js";

const CALLBACK_PREFIX = "server-confirm:";
const CONFIRM_CALLBACK = `${CALLBACK_PREFIX}confirm`;
const CANCEL_CALLBACK = `${CALLBACK_PREFIX}cancel`;
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

type PendingServerConfirmation = {
  readonly scopeKey: string;
  readonly userId: number;
  readonly messageId: number;
  readonly expiresAt: number;
  readonly onConfirm: () => Promise<void>;
};

type ServerConfirmationRequest = {
  readonly server: ServerConfig;
  readonly action: ProtectedServerAction;
  readonly onConfirm: () => Promise<void>;
};

const pendingConfirmations = new Map<string, PendingServerConfirmation>();

function getConfirmationKey(scopeKey: string, userId: number, messageId: number): string {
  return `${scopeKey}:${userId}:${messageId}`;
}

function clearExpiredConfirmations(now: number): void {
  for (const [key, confirmation] of pendingConfirmations) {
    if (confirmation.expiresAt <= now) {
      pendingConfirmations.delete(key);
    }
  }
}

function getCallbackMessageId(ctx: Context): number | null {
  const message = ctx.callbackQuery?.message;
  if (!message || !("message_id" in message)) {
    return null;
  }

  return typeof message.message_id === "number" ? message.message_id : null;
}

async function removeConfirmationMessage(ctx: Context): Promise<void> {
  try {
    await ctx.deleteMessage();
  } catch (error) {
    logger.warn("[ServerConfirmation] Failed to remove confirmation message", error);
  }
}

export async function requestServerConfirmation(
  ctx: Context,
  request: ServerConfirmationRequest,
): Promise<void> {
  if (!ctx.from) {
    return;
  }

  clearExpiredConfirmations(Date.now());

  const message = await ctx.reply(
    t("server_confirmation.prompt", {
      action: t(`server_confirmation.action.${request.action}`),
      server: request.server.name,
    }),
    {
      reply_markup: new InlineKeyboard()
        .text(t("server_confirmation.button.confirm"), CONFIRM_CALLBACK)
        .text(t("server_confirmation.button.cancel"), CANCEL_CALLBACK),
    },
  );
  const scopeKey = getScopeKeyFromContext(ctx);
  const key = getConfirmationKey(scopeKey, ctx.from.id, message.message_id);
  pendingConfirmations.set(key, {
    scopeKey,
    userId: ctx.from.id,
    messageId: message.message_id,
    expiresAt: Date.now() + CONFIRMATION_TTL_MS,
    onConfirm: request.onConfirm,
  });
}

export async function handleServerConfirmationCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (data !== CONFIRM_CALLBACK && data !== CANCEL_CALLBACK) {
    return false;
  }

  const messageId = getCallbackMessageId(ctx);
  if (!ctx.from || messageId === null) {
    await ctx.answerCallbackQuery({ text: t("server_confirmation.inactive_callback") });
    return true;
  }

  clearExpiredConfirmations(Date.now());
  const key = getConfirmationKey(getScopeKeyFromContext(ctx), ctx.from.id, messageId);
  const confirmation = pendingConfirmations.get(key);
  if (!confirmation) {
    await ctx.answerCallbackQuery({ text: t("server_confirmation.inactive_callback") });
    return true;
  }

  pendingConfirmations.delete(key);
  if (data === CANCEL_CALLBACK) {
    await ctx.answerCallbackQuery({ text: t("server_confirmation.cancelled_callback") });
    await removeConfirmationMessage(ctx);
    return true;
  }

  await ctx.answerCallbackQuery({ text: t("server_confirmation.confirmed_callback") });
  await removeConfirmationMessage(ctx);
  await confirmation.onConfirm();
  return true;
}

export function __resetServerConfirmationsForTests(): void {
  pendingConfirmations.clear();
}
