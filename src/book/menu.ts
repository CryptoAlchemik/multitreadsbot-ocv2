import { InlineKeyboard, type Context } from "grammy";
import {
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  getEffectiveGeminiModel,
  getEffectiveGeminiVoice,
} from "../tts/selection.js";
import { BOOK_CALLBACK_PREFIX } from "./types.js";
import { saveBook, type StoredBookState } from "./progress.js";
import { getSamplesStatus, ensureVoiceSamplesSent } from "./samples.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";

export function getDefaultModel(): string {
  if (GEMINI_TTS_MODELS.includes("gemini-3.8-flash-tts")) {
    return "gemini-3.8-flash-tts";
  }
  const effective = getEffectiveGeminiModel();
  return GEMINI_TTS_MODELS.includes(effective) ? effective : GEMINI_TTS_MODELS[0];
}

export function getDefaultVoice(): string {
  const effective = getEffectiveGeminiVoice();
  return GEMINI_TTS_VOICES.includes(effective) ? effective : GEMINI_TTS_VOICES[0];
}

export function formatModelLabel(model: string, isSelected: boolean): string {
  const short = model.replace(/^gemini-/, "").replace(/-tts$/, "");
  return isSelected ? `✅ ${short}` : short;
}

export function buildBookMenuKeyboard(
  book: StoredBookState,
  options: { dmBlocked?: boolean; samplesPending?: boolean } = {},
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const currentModel = book.voice?.model ?? getDefaultModel();
  const currentVoice = book.voice?.voice ?? getDefaultVoice();

  // Model selection row(s)
  for (let i = 0; i < GEMINI_TTS_MODELS.length; i++) {
    const model = GEMINI_TTS_MODELS[i];
    const isSelected = model === currentModel;
    keyboard.text(formatModelLabel(model, isSelected), `${BOOK_CALLBACK_PREFIX}${book.id}:m:${i}`);
    if (i === 1 || i === 3) keyboard.row();
  }
  keyboard.row();

  // Voice selection rows (rows of 3)
  for (let i = 0; i < GEMINI_TTS_VOICES.length; i++) {
    const voice = GEMINI_TTS_VOICES[i];
    const isSelected = voice === currentVoice;
    keyboard.text(isSelected ? `✅ ${voice}` : voice, `${BOOK_CALLBACK_PREFIX}${book.id}:v:${i}`);
    if ((i + 1) % 3 === 0 && i !== GEMINI_TTS_VOICES.length - 1) {
      keyboard.row();
    }
  }
  keyboard.row();

  // Samples button (or retry if DM blocked)
  const samplesLabel = options.dmBlocked
    ? t("book.button.retry_samples")
    : t("book.button.send_samples");
  keyboard.text(samplesLabel, `${BOOK_CALLBACK_PREFIX}${book.id}:s`);
  keyboard.row();

  // Start button
  keyboard.text(t("book.button.start"), `${BOOK_CALLBACK_PREFIX}${book.id}:start`);
  return keyboard;
}

export function buildBookMenuText(
  book: StoredBookState,
  options: { dmBlocked?: boolean; samplesPending?: boolean } = {},
): string {
  const base = t("book.menu.title", {
    title: book.title || "Audiobook",
    count: book.chapters?.length ?? 0,
  });

  const lines = [base];
  if (options.samplesPending) {
    lines.push(`\n${t("book.menu.samples_checking")}`);
  } else if (options.dmBlocked) {
    lines.push(`\n${t("book.menu.samples_dm_blocked")}`);
  } else {
    lines.push(`\n${t("book.menu.samples_sent")}`);
  }

  return lines.join("\n");
}

export async function checkAndSendSamples(
  api: Context["api"],
  userId: number,
  model: string,
  onStatusChange?: (status: { dmBlocked: boolean; pending: boolean }) => void,
): Promise<{ dmBlocked: boolean }> {
  try {
    const status = await getSamplesStatus(userId, model);
    if (status.missingVoices.length === 0) {
      return { dmBlocked: false };
    }

    onStatusChange?.({ dmBlocked: false, pending: true });
    const result = await ensureVoiceSamplesSent(api, userId, model, {
      voices: status.missingVoices,
    });
    return { dmBlocked: result.dmBlocked };
  } catch (err) {
    logger.warn("[BookMenu] Failed checking/sending voice samples", err);
    return { dmBlocked: false };
  }
}

export async function sendBookMenu(ctx: Context, book: StoredBookState): Promise<void> {
  if (!book.voice) {
    book.voice = {
      provider: "gemini",
      model: getDefaultModel(),
      voice: getDefaultVoice(),
    };
    saveBook(book);
  }

  const keyboard = buildBookMenuKeyboard(book, { samplesPending: true });
  const text = buildBookMenuText(book, { samplesPending: true });

  const sent = await ctx.api.sendMessage(book.chatId, text, {
    message_thread_id: book.threadId,
    reply_markup: keyboard,
    parse_mode: "HTML",
  });

  book.menuMessageId = sent.message_id;
  book.status = "configuring";
  saveBook(book);

  // Background samples check
  void checkAndSendSamples(ctx.api, book.userId, book.voice.model).then(async (res) => {
    if (book.menuMessageId) {
      const updatedKeyboard = buildBookMenuKeyboard(book, { dmBlocked: res.dmBlocked });
      const updatedText = buildBookMenuText(book, { dmBlocked: res.dmBlocked });
      await ctx.api
        .editMessageText(book.chatId, book.menuMessageId, updatedText, {
          reply_markup: updatedKeyboard,
          parse_mode: "HTML",
        })
        .catch(() => {});
    }
  });
}

export async function updateBookMenu(
  ctx: Context,
  book: StoredBookState,
  options: { dmBlocked?: boolean; samplesPending?: boolean } = {},
): Promise<void> {
  const messageId = book.menuMessageId ?? ctx.callbackQuery?.message?.message_id;
  if (!messageId) return;

  const keyboard = buildBookMenuKeyboard(book, options);
  const text = buildBookMenuText(book, options);

  await ctx.api
    .editMessageText(book.chatId, messageId, text, {
      reply_markup: keyboard,
      parse_mode: "HTML",
    })
    .catch((err) => {
      logger.debug("[BookMenu] Error updating menu", err);
    });
}
