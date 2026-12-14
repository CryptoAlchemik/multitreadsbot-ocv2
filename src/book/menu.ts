import { InlineKeyboard, type Context } from "grammy";
import {
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  getEffectiveGeminiModel,
  getEffectiveGeminiVoice,
} from "../tts/selection.js";
import { BOOK_CALLBACK_PREFIX, translatorProviderOf } from "./types.js";
import { saveBook, type StoredBookState } from "./progress.js";
import { getSamplesStatus, ensureVoiceSamplesSent } from "./samples.js";
import { t } from "../i18n/index.js";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { keyStore } from "./key-gate.js";
import { formatKeyRotationLabel } from "./key-menu.js";
import { getModelSelectionLists } from "../model/manager.js";
import type { FavoriteModel } from "../model/types.js";
import { formatModelForButton } from "../model/types.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { createHash } from "node:crypto";
import { orderButtonLabel } from "./failure-menu.js";


/** Telegram rejects a reply markup that is too long; translator model buttons are capped (agreed 2026-12-12). */
export const TRANSLATOR_MODEL_CHOICE_LIMIT = 15;

export interface BookMenuOptions {
  dmBlocked?: boolean;
  samplesPending?: boolean;
  /** Number of voice samples already delivered to the user's DM. */
  delivered?: number;
}

export interface SamplesRunSummary {
  dmBlocked: boolean;
  delivered: number;
  total: number;
}

/** The order applies to the next chapter, so it can change while one is still left to narrate. */
export function canSwitchPipelineOrder(book: StoredBookState): boolean {
  const isActive = book.status === "configuring" || book.status === "running" || book.status === "paused";
  return isActive && book.nextChapterIndex < book.chapters.length;
}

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

export async function getBookKeyButtonLabel(): Promise<string> {
  return formatKeyRotationLabel(keyStore(), Date.now());
}

export async function buildBookMenuKeyboard(book: StoredBookState, options: BookMenuOptions = {}): Promise<InlineKeyboard> {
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

  if (canSwitchPipelineOrder(book)) {
    keyboard.text(orderButtonLabel(book), `${BOOK_CALLBACK_PREFIX}${book.id}:order`).row();
  }
  if (book.status === "configuring") {
    keyboard.text(
      book.postVoicingTranslationEnabled ? t("book.button.translation_on") : t("book.button.translation_off"),
      `${BOOK_CALLBACK_PREFIX}${book.id}:tr:post`,
    ).row();
  } else {
    keyboard.text(
      book.postVoicingTranslationEnabled ? t("book.button.translation_on") : t("book.button.translation_off"),
      `${BOOK_CALLBACK_PREFIX}${book.id}:tr`,
    ).row();
  }
  const isGoogle = translatorProviderOf(book) === "google";
  keyboard.text(
    t(isGoogle ? (config.translator.googleMode === "key" ? "book.button.translator_google_key" : "book.button.translator_google_free") : "book.button.translator_model"),
    `${BOOK_CALLBACK_PREFIX}${book.id}:trprov`,
  ).row();
  if (!isGoogle) {
    keyboard.text(t("book.button.translator_pick_model"), `${BOOK_CALLBACK_PREFIX}${book.id}:trpick`).row();
  }
  if (book.status === "done" && book.postVoicingTranslationEnabled === true) {
    const completedWithoutTranslation = book.chapters.filter((chapter) => chapter.status === "done" && book.translatedChapters?.[chapter.index]?.state !== "complete");
    if (completedWithoutTranslation.length > 0) {
      keyboard.text(t("book.translation.translate_remaining"), `${BOOK_CALLBACK_PREFIX}${book.id}:translate_remaining`).row();
    }
    for (const chapter of book.chapters) {
      if (chapter.status !== "done") continue;
      const translated = book.translatedChapters?.[chapter.index];
      if (translated?.state === "complete") continue;
      keyboard.text(t("book.translation.translate_chapter", { chapter: chapter.index + 1 }), `${BOOK_CALLBACK_PREFIX}${book.id}:translate_chapter:${chapter.index}`).row();
    }
  }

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

  // Samples button (sends only the missing voices; label says retry when DM was blocked)
  const samplesLabel = options.dmBlocked
    ? t("book.button.retry_samples")
    : t("book.button.send_samples");
  keyboard.text(samplesLabel, `${BOOK_CALLBACK_PREFIX}${book.id}:s`);
  keyboard.row();

  // Intermediate-part toggle (default off), key chooser and start button
  const partsLabel = book.sendIntermediateParts ? t("book.button.parts_on") : t("book.button.parts_off");
  keyboard.text(partsLabel, `${BOOK_CALLBACK_PREFIX}${book.id}:p`);
  keyboard.row();
  const keyLabel = await getBookKeyButtonLabel().catch(() => t("book.button.keys", { available: 0, total: 0 }));
  keyboard.text(keyLabel, `${BOOK_CALLBACK_PREFIX}${book.id}:keys`);
  keyboard.row();
  if (book.status === "configuring") {
    keyboard.text(t("book.button.start"), `${BOOK_CALLBACK_PREFIX}${book.id}:start`);
  }
  return keyboard;
}

/** Second-level screen: the translator model list (capped) and a Back button to the main menu. */
export async function buildTranslatorModelKeyboard(book: StoredBookState): Promise<InlineKeyboard> {
  const keyboard = new InlineKeyboard();
  const translatorScope = createScopeKeyFromParams({
    chatId: book.chatId,
    threadId: book.threadId,
    context: book.threadId === 1 ? SCOPE_CONTEXT.GROUP_GENERAL : SCOPE_CONTEXT.GROUP_TOPIC,
  });
  const translatorModels = await getModelSelectionLists(translatorScope);
  const currentTranslator = book.translatorModel;
  const choices = uniqueModels([
    ...(currentTranslator ? [currentTranslator] : []),
    ...translatorModels.favorites,
    ...translatorModels.recent,
    ...translatorModels.available,
  ]).slice(0, TRANSLATOR_MODEL_CHOICE_LIMIT);
  for (const model of choices) {
    const selected = currentTranslator?.providerID === model.providerID && currentTranslator.modelID === model.modelID;
    const fullCallback = `${BOOK_CALLBACK_PREFIX}${book.id}:trmodel:${model.providerID}:${model.modelID}`;
    let callback = fullCallback;
    if (Buffer.byteLength(fullCallback, "utf8") > 64) {
      const key = createHash("sha256").update(JSON.stringify([model.providerID, model.modelID])).digest("hex");
      callback = `${BOOK_CALLBACK_PREFIX}${book.id}:trmodel:x${key}`;
      if (Buffer.byteLength(callback, "utf8") > 64) continue;
    }
    keyboard.text(
      `${selected ? "✅ " : ""}${formatModelForButton(model.providerID, model.modelID)}`,
      callback,
    ).row();
  }
  keyboard.text(t("book.button.back"), `${BOOK_CALLBACK_PREFIX}${book.id}:trback`);
  return keyboard;
}

function uniqueModels(models: readonly FavoriteModel[]): FavoriteModel[] {
  return [...new Map(models.map((model) => [`${model.providerID}/${model.modelID}`, model])).values()];
}

export function buildBookMenuText(book: StoredBookState, options: BookMenuOptions = {}): string {
  const base = t("book.menu.title", {
    title: book.title || "Audiobook",
    count: book.chapters?.length ?? 0,
  });
  const total = GEMINI_TTS_VOICES.length;
  const delivered = options.delivered ?? 0;

  const lines = [base];
  if (options.samplesPending) {
    lines.push(`\n${t("book.menu.samples_checking", { delivered, total })}`);
  } else if (options.dmBlocked) {
    lines.push(`\n${t("book.menu.samples_dm_blocked")}`);
  } else if (delivered >= total) {
    lines.push(`\n${t("book.menu.samples_sent")}`);
  } else {
    lines.push(`\n${t("book.menu.samples_partial", { delivered, total })}`);
  }

  return lines.join("\n");
}

export async function checkAndSendSamples(
  api: Context["api"],
  userId: number,
  model: string,
): Promise<SamplesRunSummary> {
  let dmBlocked = false;
  try {
    const run = await ensureVoiceSamplesSent(api, userId, model);
    dmBlocked = run.dmBlocked;
  } catch (err) {
    logger.warn("[BookMenu] Failed checking/sending voice samples", err);
  }
  const status = await getSamplesStatus(userId);
  return { dmBlocked, delivered: status.sentVoices.length, total: GEMINI_TTS_VOICES.length };
}

/**
 * Runs the samples delivery in the background and re-renders the menu text
 * once it finishes. Concurrent calls for the same user share one run.
 */
export function startSamplesRun(
  api: Context["api"],
  book: StoredBookState,
  model: string,
  menuMessageId: number | undefined,
): void {
  void checkAndSendSamples(api, book.userId, model).then(async (summary) => {
    if (!menuMessageId) return;
    const text = buildBookMenuText(book, { dmBlocked: summary.dmBlocked, delivered: summary.delivered });
    const keyboard = await buildBookMenuKeyboard(book, { dmBlocked: summary.dmBlocked });
    await Promise.resolve(
      api.editMessageText(book.chatId, menuMessageId, text, {
        reply_markup: keyboard,
        parse_mode: "HTML",
      }),
    )
      .catch((err) => {
        // Includes "message is not modified" when nothing changed
        logger.debug("[BookMenu] Samples menu not re-rendered", err);
      });
  });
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

  const status = await getSamplesStatus(book.userId);
  const options: BookMenuOptions = { samplesPending: true, delivered: status.sentVoices.length };
  const keyboard = await buildBookMenuKeyboard(book, options);
  const text = buildBookMenuText(book, options);

  const sent = await ctx.api.sendMessage(book.chatId, text, {
    message_thread_id: book.threadId,
    reply_markup: keyboard,
    parse_mode: "HTML",
  });

  book.menuMessageId = sent.message_id;
  book.status = "configuring";
  saveBook(book);

  startSamplesRun(ctx.api, book, book.voice.model, sent.message_id);
}

export async function updateBookMenu(
  ctx: Context,
  book: StoredBookState,
  options: BookMenuOptions = {},
): Promise<void> {
  const messageId = book.menuMessageId ?? ctx.callbackQuery?.message?.message_id;
  if (!messageId) return;

  const keyboard = await buildBookMenuKeyboard(book, options);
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
