import { Context, InlineKeyboard } from "grammy";
import {
  isFormAlreadySettledError,
  isFormNotFoundError,
  type SessionFormReplyInput,
} from "@opencode/client";
import { questionManager } from "../../question/manager.js";
import type { Question } from "../../question/types.js";
import { getClientForServer } from "../../server/client-scope.js";
import { getCurrentProject } from "../../settings/manager.js";
import { getCurrentSession } from "../../session/manager.js";
import { summaryAggregator } from "../../summary/aggregator.js";
import { interactionManager } from "../../interaction/manager.js";
import { DEFAULT_ALLOWED_INTERACTION_COMMANDS } from "../../interaction/manager.js";
import { logger } from "../../utils/logger.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { t } from "../../i18n/index.js";
import {
  getScopeFromKey,
  getScopeKeyFromContext,
  getThreadIdFromScopeKey,
  getThreadSendOptions,
} from "../scope.js";
import { processUserPrompt, type ProcessPromptDeps } from "./prompt.js";
import {
  getTelegramRetryAfterMs,
  isTelegramMessageNotEditableError,
  isTelegramMessageNotModifiedError,
} from "../utils/send-with-markdown-fallback.js";
import {
  removeQuestionForm,
  saveQuestionForm,
  takeStoredQuestionForm,
} from "../../question/form-store.js";

const MAX_BUTTON_LENGTH = 60;
const MAX_QUESTION_TEXT_LENGTH = 3500;
const QUESTION_ALLOWED_COMMANDS = [...DEFAULT_ALLOWED_INTERACTION_COMMANDS, "/last"];
const BOOLEAN_OPTIONS = [
  { label: "✅ True", description: "", value: "true" },
  { label: "❌ False", description: "", value: "false" },
] as const;
const FORM_REPLY_TIMEOUT_MS = 15_000;
const MAX_QUESTION_SEND_RETRIES = 3;
const MAX_CLOSED_FORM_IDS = 200;
const closedFormIDs = new Set<string>();
const SAFE_STRING_PATTERNS = new Map<string, RegExp>([["^[a-z]+$", /^[a-z]+$/]]);
const QUESTION_REPOSITION_INTERVAL_MS = 180_000;
const questionRepositionTimers = new Map<string, ReturnType<typeof setTimeout>>();

type FormAnswerValue = SessionFormReplyInput["answer"][string];

let promptFallbackDeps: ProcessPromptDeps | null = null;

export function noteQuestionTopicMessage(chatId: number, threadId: number | null): void {
  const scopeKey = getScopeKeyForTopic(chatId, threadId);
  questionManager.markTopicMessageAfterQuestion(scopeKey);
}

function getScopeKeyForTopic(chatId: number, threadId: number | null): string {
  return threadId === null ? `chat:${chatId}` : `${chatId}:${threadId}`;
}

function stopQuestionRepositioning(scopeKey: string): void {
  const timer = questionRepositionTimers.get(scopeKey);
  if (timer !== undefined) clearTimeout(timer);
  questionRepositionTimers.delete(scopeKey);
}

function scheduleQuestionRepositioning(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
): void {
  stopQuestionRepositioning(scopeKey);
  const timer = setTimeout(() => {
    questionRepositionTimers.delete(scopeKey);
    void repositionQuestionIfNeeded(bot, chatId, scopeKey, threadId);
  }, QUESTION_REPOSITION_INTERVAL_MS);
  timer.unref?.();
  questionRepositionTimers.set(scopeKey, timer);
}

async function repositionQuestionIfNeeded(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
): Promise<void> {
  if (!questionManager.isActive(scopeKey) || !questionManager.consumeTopicMessageAfterQuestion(scopeKey)) return;
  const messageIds = questionManager.getMessageIds(scopeKey);
  const activeMessageId = questionManager.getActiveMessageId(scopeKey);
  questionManager.clearActiveMessage(scopeKey);
  questionManager.clearMessageIds(scopeKey);
  if (activeMessageId === null) return;
  try {
    await showCurrentQuestion(bot, chatId, scopeKey, threadId);
  } catch (error) {
    questionManager.setActiveMessageId(activeMessageId, scopeKey);
    for (const messageId of messageIds) questionManager.addMessageId(messageId, scopeKey);
    logger.warn("[QuestionHandler] Could not repost active question", { scopeKey, error });
    scheduleQuestionRepositioning(bot, chatId, scopeKey, threadId);
    return;
  }
  await Promise.all(messageIds.map(async (messageId) => {
    try {
      await bot.deleteMessage(chatId, messageId);
    } catch (error) {
      logger.debug("[QuestionHandler] Could not delete previous question message", { scopeKey, messageId, error });
    }
  }));
}

/** Registers the prompt pipeline dependencies used to deliver answers of closed forms as messages. */
export function setQuestionPromptDeps(deps: ProcessPromptDeps): void {
  promptFallbackDeps = deps;
}

function isV2FormQuestion(question: Pick<Question, "protocol">): boolean {
  return question.protocol === "value";
}

function isOptionalV2Scalar(question: Pick<Question, "protocol" | "required" | "multiple" | "type">): boolean {
  return isV2FormQuestion(question) && question.required !== true && !question.multiple && (question.type === "string" || question.type === "number" || question.type === "integer" || question.type === "boolean");
}

function parseFormAnswer(question: Question, customAnswer: string | undefined, selectedValues: readonly string[]): FormAnswerValue | undefined {
  if (question.type === "multiselect" || question.multiple) {
    if (selectedValues.length < (question.minItems ?? (question.required ? 1 : 0)) || selectedValues.length > (question.maxItems ?? Infinity)) return undefined;
    return selectedValues.every((value) => question.options.some((option) => option.value === value)) ? selectedValues : undefined;
  }
  const rawAnswer = customAnswer ?? selectedValues[0];
  if (rawAnswer === undefined) return undefined;
  switch (question.type) {
    case "number": {
      const value = Number(rawAnswer);
      return Number.isFinite(value) && rawAnswer.trim() !== "" && value >= (question.minimum ?? -Infinity) && value <= (question.maximum ?? Infinity) ? value : undefined;
    }
    case "integer": {
      const value = Number(rawAnswer);
      return Number.isInteger(value) && rawAnswer.trim() !== "" && value >= (question.minimum ?? -Infinity) && value <= (question.maximum ?? Infinity) ? value : undefined;
    }
    case "boolean":
      return rawAnswer === "true" ? true : rawAnswer === "false" ? false : undefined;
    case "string":
    case undefined: {
      if (rawAnswer.trim() === "" || rawAnswer.length < (question.minLength ?? 0) || rawAnswer.length > (question.maxLength ?? Infinity)) return undefined;
      if (question.patternInvalid || (question.pattern && !matchesPattern(question.pattern, rawAnswer)) || !matchesFormat(question.format, rawAnswer)) return undefined;
      if (question.options.length > 0 && question.custom !== true && !question.options.some((option) => option.value === rawAnswer)) return undefined;
      return rawAnswer;
    }
    default:
      return undefined;
  }
}

function matchesPattern(pattern: string, value: string): boolean {
  return SAFE_STRING_PATTERNS.get(pattern)?.test(value) ?? false;
}

function matchesFormat(format: Question["format"] | undefined, value: string): boolean {
  switch (format) {
    case undefined: return true;
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    case "uri": {
      try {
        new URL(value);
        return true;
      } catch (error) {
        if (error instanceof TypeError) return false;
        throw error;
      }
    }
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
    case "date-time": return /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
  }
}

export function markQuestionClosed(formID: string): void {
  closedFormIDs.delete(formID);
  closedFormIDs.add(formID);
  if (closedFormIDs.size > MAX_CLOSED_FORM_IDS) {
    const oldest = closedFormIDs.values().next().value;
    if (oldest !== undefined) {
      closedFormIDs.delete(oldest);
    }
  }
}

export function wasQuestionClosed(formID: string): boolean {
  return closedFormIDs.has(formID);
}

function getCallbackMessageId(ctx: Context): number | null {
  const message = ctx.callbackQuery?.message;
  if (!message || !("message_id" in message)) {
    return null;
  }

  const messageId = (message as { message_id?: number }).message_id;
  return typeof messageId === "number" ? messageId : null;
}

function clearQuestionInteraction(reason: string, scopeKey: string): void {
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.kind === "question") {
    interactionManager.clear(reason, scopeKey);
  }
}

function clearQuestionState(reason: string, scopeKey: string, expectedRequestID: string | null): void {
  if (questionManager.getRequestID(scopeKey) !== expectedRequestID) {
    return;
  }
  clearQuestionInteraction(reason, scopeKey);
  stopQuestionRepositioning(scopeKey);
  questionManager.clear(scopeKey);
  removeQuestionForm(scopeKey);
}

function syncQuestionInteractionState(
  expectedInput: "callback" | "mixed",
  questionIndex: number,
  messageId: number | null,
  scopeKey: string,
): void {
  const metadata: Record<string, unknown> = {
    questionIndex,
    inputMode: expectedInput === "mixed" ? "custom" : "options",
  };

  const requestID = questionManager.getRequestID(scopeKey);
  if (requestID) {
    metadata.requestID = requestID;
  }

  if (messageId !== null) {
    metadata.messageId = messageId;
  }

  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.kind === "question") {
    interactionManager.transition(
      {
        expectedInput,
        allowedCommands: QUESTION_ALLOWED_COMMANDS,
        metadata,
      },
      scopeKey,
    );
    return;
  }

  interactionManager.start(
    {
      kind: "question",
      expectedInput,
      allowedCommands: QUESTION_ALLOWED_COMMANDS,
      metadata,
    },
    scopeKey,
  );
}

export async function handleQuestionCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith("question:")) {
    return false;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const callbackMessageId = getCallbackMessageId(ctx);

  if (
    !questionManager.isActive(scopeKey) ||
    !questionManager.isActiveMessage(callbackMessageId, scopeKey)
  ) {
    clearQuestionInteraction("question_inactive_callback", scopeKey);
    await ctx.answerCallbackQuery({ text: t("question.inactive_callback"), show_alert: true });
    return true;
  }

  const parts = data.split(":");
  const action = parts[1];
  const questionIndex = Number.parseInt(parts[2], 10);
  if (Number.isNaN(questionIndex) || questionIndex !== questionManager.getCurrentIndex(scopeKey)) {
    await ctx.answerCallbackQuery({ text: t("question.inactive_callback"), show_alert: true });
    return true;
  }

  if (action === "cancel") {
    if (questionManager.isDetached(scopeKey)) {
      await releaseQuestion(ctx.api, scopeKey, ctx.chat?.id, INTERACTION_CLEAR_REASON.QUESTION_CANCELLED);
      await ctx.answerCallbackQuery();
      return true;
    }
    questionManager.clearCustomInput(scopeKey);
    questionManager.clearActiveMessage(scopeKey);
    removeQuestionForm(scopeKey);
    syncQuestionInteractionState("callback", questionIndex, null, scopeKey);
    await ctx.editMessageText(t("question.cancelled")).catch(() => {});
    await ctx.answerCallbackQuery();
    return true;
  }

  if (action === "custom") {
    const question = questionManager.getCurrentQuestion(scopeKey);
    if (!question || (isV2FormQuestion(question) && (question.multiple || (question.options.length > 0 && question.custom !== true)))) {
      await ctx.answerCallbackQuery({ text: t("question.processing_error_callback"), show_alert: true });
      return true;
    }
    questionManager.startCustomInput(questionIndex, scopeKey);
    syncQuestionInteractionState(
      "mixed",
      questionIndex,
      questionManager.getActiveMessageId(scopeKey),
      scopeKey,
    );
    await ctx.answerCallbackQuery({ text: t("question.enter_custom_callback"), show_alert: true });
    return true;
  }

  if (action === "skip") {
    const question = questionManager.getCurrentQuestion(scopeKey);
    if (!question || !isOptionalV2Scalar(question)) {
      await ctx.answerCallbackQuery({ text: t("question.processing_error_callback"), show_alert: true });
      return true;
    }
    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
    await showNextQuestion(ctx, scopeKey);
    return true;
  }

  if (action === "select") {
    const optionIndex = Number.parseInt(parts[3], 10);
    if (Number.isNaN(optionIndex)) {
      await ctx.answerCallbackQuery({
        text: t("question.processing_error_callback"),
        show_alert: true,
      });
      return true;
    }

    questionManager.selectOption(questionIndex, optionIndex, scopeKey);
    const question = questionManager.getCurrentQuestion(scopeKey);
    if (!question) {
      return true;
    }

    if (question.type === "boolean") {
      const value = BOOLEAN_OPTIONS[optionIndex]?.value;
      if (!value) {
        await ctx.answerCallbackQuery({ text: t("question.processing_error_callback"), show_alert: true });
        return true;
      }
      questionManager.setCustomAnswer(questionIndex, value, scopeKey);
    }

    if (isV2FormQuestion(question) && !question.multiple) {
      const selectedValues = Array.from(questionManager.getSelectedOptions(questionIndex, scopeKey))
        .map((selectedOptionIndex) => (question.type === "boolean" ? BOOLEAN_OPTIONS[selectedOptionIndex]?.value : question.options[selectedOptionIndex]?.value))
        .filter((value): value is string => typeof value === "string");
      const parsedAnswer = parseFormAnswer(
        question,
        questionManager.getCustomAnswer(questionIndex, scopeKey),
        selectedValues,
      );
      if (parsedAnswer !== undefined) questionManager.setFormAnswer(questionIndex, parsedAnswer, scopeKey);
    }

    if (question.multiple) {
      saveQuestionForm(scopeKey);
      await updateQuestionMessage(ctx, scopeKey);
      await ctx.answerCallbackQuery();
      return true;
    }

    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
    await showNextQuestion(ctx, scopeKey);
    return true;
  }

  if (action === "submit") {
    const question = questionManager.getCurrentQuestion(scopeKey);
    if (!question) {
      await ctx.answerCallbackQuery({ text: t("question.processing_error_callback"), show_alert: true });
      return true;
    }
    if (!isV2FormQuestion(question) && !questionManager.getSelectedAnswer(questionIndex, scopeKey)) {
      await ctx.answerCallbackQuery({
        text: t("question.select_one_required_callback"),
        show_alert: true,
      });
      return true;
    }
    const selectedValues = Array.from(questionManager.getSelectedOptions(questionIndex, scopeKey))
      .map((optionIndex) => question.options[optionIndex]?.value)
      .filter((value): value is string => typeof value === "string");
    if (isV2FormQuestion(question) && parseFormAnswer(question, undefined, selectedValues) === undefined) {
      await ctx.answerCallbackQuery({
        text: t("question.select_one_required_callback"),
        show_alert: true,
      });
      return true;
    }

    if (isV2FormQuestion(question)) {
      const parsedAnswer = parseFormAnswer(
        question,
        questionManager.getCustomAnswer(questionIndex, scopeKey),
        selectedValues,
      );
      if (parsedAnswer !== undefined) questionManager.setFormAnswer(questionIndex, parsedAnswer, scopeKey);
    }

    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
    await showNextQuestion(ctx, scopeKey);
    return true;
  }

  await ctx.answerCallbackQuery({
    text: t("question.processing_error_callback"),
    show_alert: true,
  });
  return true;
}

async function updateQuestionMessage(ctx: Context, scopeKey: string): Promise<void> {
  const question = questionManager.getCurrentQuestion(scopeKey);
  if (!question) {
    return;
  }

  await ctx
    .editMessageText(formatQuestionText(question, scopeKey), {
      reply_markup: buildQuestionKeyboard(
        question,
        questionManager.getSelectedOptions(questionManager.getCurrentIndex(scopeKey), scopeKey),
        scopeKey,
      ),
    })
    .catch(() => {});
}

export async function showCurrentQuestion(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
  ctx?: Context,
): Promise<void> {
  stopQuestionRepositioning(scopeKey);
  const requestID = questionManager.getRequestID(scopeKey);
  let question = questionManager.getCurrentQuestion(scopeKey);
  while (question && isV2FormQuestion(question) && (question.type === "external" || !isActiveFormQuestion(question, scopeKey) || question.hidden || question.default !== undefined)) {
    if (isActiveFormQuestion(question, scopeKey) && question.default !== undefined) {
      questionManager.setFormAnswer(questionManager.getCurrentIndex(scopeKey), question.default, scopeKey);
    }
    questionManager.nextQuestion(scopeKey);
    question = questionManager.getCurrentQuestion(scopeKey);
  }
  if (!question) {
    await showPollSummary(bot, chatId, scopeKey, threadId, ctx);
    return;
  }
  const detachedAtSend = questionManager.isDetached(scopeKey);
  let message: Awaited<ReturnType<typeof bot.sendMessage>> | null = null;
  for (let attempt = 0; attempt <= MAX_QUESTION_SEND_RETRIES; attempt++) {
    try {
      message = await bot.sendMessage(chatId, formatQuestionText(question, scopeKey), {
        reply_markup: buildQuestionKeyboard(
          question,
          questionManager.getSelectedOptions(questionManager.getCurrentIndex(scopeKey), scopeKey),
          scopeKey,
        ),
        ...getThreadSendOptions(threadId),
      });
      break;
    } catch (error) {
      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (retryAfterMs === null || attempt === MAX_QUESTION_SEND_RETRIES) throw error;
      logger.warn(
        `[QuestionHandler] Retrying question after Telegram 429: requestID=${requestID}, attempt=${attempt + 1}, retryAfterMs=${retryAfterMs}`,
      );
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
    }
  }
  if (!message) throw new Error("Question message send failed without Telegram response");

  if (questionManager.getRequestID(scopeKey) !== requestID) {
    await bot.deleteMessage(chatId, message.message_id).catch((error) => {
      logger.debug("[QuestionHandler] Failed to delete question shown after dismissal", { requestID, error });
    });
    return;
  }

  questionManager.addMessageId(message.message_id, scopeKey);
  questionManager.setActiveMessageId(message.message_id, scopeKey);
  saveQuestionForm(scopeKey);
  scheduleQuestionRepositioning(bot, chatId, scopeKey, threadId);
  syncQuestionInteractionState(
    "callback",
    questionManager.getCurrentIndex(scopeKey),
    questionManager.getActiveMessageId(scopeKey),
    scopeKey,
  );
  if (!detachedAtSend && questionManager.isDetached(scopeKey)) {
    await announceDetachedQuestion(bot, scopeKey, requestID ?? "");
  }
  summaryAggregator.stopTypingIndicator();
}

export async function handleQuestionTextAnswer(
  ctx: Context,
  answerText: string | null = null,
): Promise<void> {
  const text = answerText ?? ctx.message?.text ?? null;
  if (!text) return;

  const scopeKey = getScopeKeyFromContext(ctx);
  const currentIndex = questionManager.getCurrentIndex(scopeKey);
  const question = questionManager.getCurrentQuestion(scopeKey);
  if (!question) return;

  if (isV2FormQuestion(question) && parseFormAnswer(question, text, []) === undefined) {
    await ctx.reply(t("question.processing_error_callback"));
    return;
  }

  if (isV2FormQuestion(question)) {
    const parsedAnswer = parseFormAnswer(question, text, []);
    if (parsedAnswer !== undefined) questionManager.setFormAnswer(currentIndex, parsedAnswer, scopeKey);
  }

  questionManager.setCustomAnswer(currentIndex, text, scopeKey);
  questionManager.clearCustomInput(scopeKey);

  const activeMessageId = questionManager.getActiveMessageId(scopeKey);
  if (activeMessageId !== null && ctx.chat) {
    await ctx.api.deleteMessage(ctx.chat.id, activeMessageId).catch(() => {});
  }

  await showNextQuestion(ctx, scopeKey);
}

/** Re-attaches a form that was on screen before a restart, editing its existing prompt instead of posting a new one. */
export async function resumePersistedQuestionForm(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
  requestID: string,
): Promise<boolean> {
  const stored = takeStoredQuestionForm(scopeKey, requestID);
  if (!stored || stored.activeMessageId === null) {
    return false;
  }

  questionManager.restore(scopeKey, stored);
  const question = questionManager.getCurrentQuestion(scopeKey);
  const messageId = stored.activeMessageId;
  if (!question) {
    questionManager.clear(scopeKey);
    return false;
  }

  try {
    await bot.editMessageText(chatId, messageId, formatQuestionText(question, scopeKey), {
      reply_markup: buildQuestionKeyboard(
        question,
        questionManager.getSelectedOptions(questionManager.getCurrentIndex(scopeKey), scopeKey),
        scopeKey,
      ),
    });
  } catch (error) {
    if (isTelegramMessageNotEditableError(error)) {
      logger.info("[QuestionHandler] Restored prompt is gone, posting the current question again", { requestID, scopeKey });
      questionManager.clearActiveMessage(scopeKey);
      await showCurrentQuestion(bot, chatId, scopeKey, threadId);
      return true;
    }
    if (!isTelegramMessageNotModifiedError(error)) {
      logger.warn("[QuestionHandler] Could not re-attach restored prompt, keeping restored state", { requestID, scopeKey, error });
    }
  }

  scheduleQuestionRepositioning(bot, chatId, scopeKey, threadId);
  syncQuestionInteractionState("callback", questionManager.getCurrentIndex(scopeKey), messageId, scopeKey);
  return true;
}

async function showNextQuestion(ctx: Context, scopeKey: string): Promise<void> {
  questionManager.nextQuestion(scopeKey);
  saveQuestionForm(scopeKey);
  if (!ctx.chat) {
    return;
  }

  const threadId = getThreadIdFromScopeKey(scopeKey);
  if (questionManager.hasNextQuestion(scopeKey)) {
    await showCurrentQuestion(ctx.api, ctx.chat.id, scopeKey, threadId, ctx);
  } else {
    await showPollSummary(ctx.api, ctx.chat.id, scopeKey, threadId, ctx);
  }
}

async function showPollSummary(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
  ctx?: Context,
): Promise<void> {
  const answers = questionManager.getAllAnswers(scopeKey);
  const formID = questionManager.getRequestID(scopeKey);
  const delivery = await sendAllAnswersToAgent(bot, chatId, scopeKey, threadId, ctx);
  if (delivery === "failed") {
    return;
  }

  clearQuestionState("question_completed", scopeKey, formID);

  if (delivery === "nothing_to_send") {
    await bot
      .sendMessage(chatId, t("question.late_answers_empty"), getThreadSendOptions(threadId))
      .catch((error) => {
        logger.debug("[QuestionHandler] Failed to send empty late answer notice", { formID, error });
      });
    return;
  }

  if (delivery === "sent_as_message") {
    await bot
      .sendMessage(chatId, t("question.answers_sent_as_message"), getThreadSendOptions(threadId))
      .catch((error) => {
        logger.debug("[QuestionHandler] Failed to send late answer notice", { formID, error });
      });
    return;
  }

  if (answers.length === 0) {
    await bot.sendMessage(
      chatId,
      t("question.completed_no_answers"),
      getThreadSendOptions(threadId),
    );
  } else {
    await bot.sendMessage(chatId, formatAnswersSummary(answers), getThreadSendOptions(threadId));
  }
}

async function abortAnswerFlow(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
  formID: string | null,
  messageKey: Parameters<typeof t>[0],
): Promise<"failed"> {
  clearQuestionState(INTERACTION_CLEAR_REASON.QUESTION_ERROR, scopeKey, formID);
  await bot.sendMessage(chatId, t(messageKey), getThreadSendOptions(threadId)).catch((error) => {
    logger.debug("[QuestionHandler] Failed to send answer flow error notice", { formID, error });
  });
  return "failed";
}

type AnswerDelivery = "sent" | "sent_as_message" | "nothing_to_send" | "failed";

function formatAnswerValue(question: Question, value: FormAnswerValue): string {
  const labelOf = (item: string): string =>
    question.options.find((option) => option.value === item)?.label ?? item;
  return typeof value === "object" ? value.map(labelOf).join(", ") : labelOf(String(value));
}

const collapseLines = (value: string): string => value.replace(/\s*\n\s*/g, " ");

/** Agent-facing text (not UI): the answers of a form that can no longer be replied to. */
function buildLateAnswerPrompt(
  scopeKey: string,
  answer: Readonly<Record<string, FormAnswerValue>>,
): string | null {
  const lines = questionManager.getQuestions(scopeKey).flatMap((question) => {
    const value = question.key === undefined ? undefined : answer[question.key];
    return value === undefined
      ? []
      : [
          `Q: ${collapseLines(question.question)}`,
          `A: ${collapseLines(formatAnswerValue(question, value))}`,
        ];
  });
  return lines.length === 0
    ? null
    : ["Answer to your earlier question (the form was already closed):", ...lines].join("\n");
}

async function sendAnswersAsMessage(
  ctx: Context | undefined,
  scopeKey: string,
  text: string,
): Promise<boolean> {
  const sessionRoute = questionManager.getSessionRoute(scopeKey);
  if (!ctx || !promptFallbackDeps || !sessionRoute) {
    return false;
  }

  try {
    return await processUserPrompt(ctx, text, promptFallbackDeps, [], {
      confirmedSessionRoute: sessionRoute,
    });
  } catch (error) {
    logger.error("[QuestionHandler] Failed to send late answers as a regular message", {
      scopeKey,
      error,
    });
    return false;
  }
}

async function sendAllAnswersToAgent(
  bot: Context["api"],
  chatId: number,
  scopeKey: string,
  threadId: number | null,
  ctx?: Context,
): Promise<AnswerDelivery> {
  const currentSession = getCurrentSession(scopeKey);
  const currentProject = getCurrentProject(scopeKey);
  const formID = questionManager.getRequestID(scopeKey);
  const isV2Form = questionManager.getQuestions(scopeKey).some(isV2FormQuestion);
  const serverId =
    questionManager.getSessionRoute(scopeKey)?.serverId ??
    currentSession?.serverId ??
    currentProject?.serverId ??
    "default";

  if (!formID) {
    if (isV2Form) {
      return abortAnswerFlow(bot, chatId, scopeKey, threadId, null, "question.no_active_request");
    }
    return "sent";
  }

  const sessionID = questionManager.getSessionRoute(scopeKey)?.sessionId ?? currentSession?.id;
  if (!sessionID) {
    if (isV2Form) {
      return abortAnswerFlow(bot, chatId, scopeKey, threadId, formID, "question.no_active_request");
    }
    return "sent";
  }

  const answer: Record<string, FormAnswerValue> = {};
  for (const [questionIndex, question] of questionManager.getQuestions(scopeKey).entries()) {
    if (question.protocol !== "value" || !question.key || question.type === "external" || !isActiveFormQuestion(question, scopeKey)) continue;
    const storedAnswer = questionManager.getFormAnswer(questionIndex, scopeKey);
    if (storedAnswer !== undefined) {
      answer[question.key] = storedAnswer;
      continue;
    }
    const customAnswer = questionManager.getCustomAnswer(questionIndex, scopeKey);
    const selectedValues = Array.from(questionManager.getSelectedOptions(questionIndex, scopeKey))
      .map((optionIndex) => question.options[optionIndex]?.value)
      .filter((value): value is string => typeof value === "string");
    const parsedAnswer = parseFormAnswer(question, customAnswer, selectedValues);
    if (parsedAnswer !== undefined) {
      answer[question.key] = parsedAnswer;
    } else if (question.required) {
      return abortAnswerFlow(bot, chatId, scopeKey, threadId, formID, "question.processing_error_callback");
    }
  }

  const deliverAsMessage = async (): Promise<AnswerDelivery> => {
    const prompt = buildLateAnswerPrompt(scopeKey, answer);
    if (prompt === null) {
      return "nothing_to_send";
    }
    const delivered = await sendAnswersAsMessage(ctx, scopeKey, prompt);
    return delivered
      ? "sent_as_message"
      : abortAnswerFlow(bot, chatId, scopeKey, threadId, formID, "question.expired_not_delivered");
  };

  if (questionManager.isDetached(scopeKey)) {
    return deliverAsMessage();
  }

  try {
    const { client } = await getClientForServer(serverId);
    await client.session.form.reply(
      { sessionID, formID, answer },
      { signal: AbortSignal.timeout(FORM_REPLY_TIMEOUT_MS) },
    );
    markQuestionClosed(formID);
  } catch (error) {
    logger.error(
      `[QuestionHandler] Failed to send answers via session.form.reply: formID=${formID}, sessionId=${sessionID}`,
      error,
    );
    if (isFormNotFoundError(error) || isFormAlreadySettledError(error)) {
      return deliverAsMessage();
    }
    return abortAnswerFlow(bot, chatId, scopeKey, threadId, formID, "question.send_answers_error");
  }
  return "sent";
}

/**
 * Handle a question closed server-side. Answered elsewhere: delete the Telegram prompts and
 * clear local state. Cancelled: keep the prompt alive but detach it from the server form, so a
 * late answer is delivered to the agent as a regular message.
 */
export async function dismissQuestionRequest(
  api: Context["api"],
  formID: string,
  { reason, serverId }: { reason: "replied" | "cancelled"; serverId?: string },
): Promise<boolean> {
  markQuestionClosed(formID);
  const scopeKey = questionManager.findScopeKeysByRequestID(formID).find((candidate) => {
    const routeServerId = questionManager.getSessionRoute(candidate)?.serverId;
    return !serverId || !routeServerId || routeServerId === serverId;
  });
  if (!scopeKey) {
    return false;
  }

  if (reason === "cancelled") {
    stopQuestionRepositioning(scopeKey);
    removeQuestionForm(scopeKey);
    if (questionManager.markDetached(scopeKey)) {
      logger.info(`[QuestionHandler] Detached question: formID=${formID}, scope=${scopeKey}`);
      await announceDetachedQuestion(api, scopeKey, formID);
    }
    return true;
  }

  await releaseQuestion(
    api,
    scopeKey,
    getScopeFromKey(scopeKey)?.chatId,
    INTERACTION_CLEAR_REASON.QUESTION_REPLIED_ELSEWHERE,
  );
  logger.info(`[QuestionHandler] Dismissed question: formID=${formID}, scope=${scopeKey}, reason=${reason}`);

  return true;
}

async function announceDetachedQuestion(api: Context["api"], scopeKey: string, formID: string): Promise<void> {
  const scope = getScopeFromKey(scopeKey);
  if (!scope) {
    return;
  }

  const question = questionManager.getCurrentQuestion(scopeKey);
  const activeMessageId = questionManager.getActiveMessageId(scopeKey);
  if (question && activeMessageId !== null) {
    try {
      await api.editMessageText(scope.chatId, activeMessageId, formatQuestionText(question, scopeKey), {
        reply_markup: buildQuestionKeyboard(
          question,
          questionManager.getSelectedOptions(questionManager.getCurrentIndex(scopeKey), scopeKey),
          scopeKey,
        ),
      });
      return;
    } catch (error) {
      logger.debug("[QuestionHandler] Failed to edit prompt with detached notice", { formID, error });
    }
  }

  await api
    .sendMessage(scope.chatId, t("question.detached_notice"), getThreadSendOptions(scope.threadId))
    .catch((error) => {
      logger.warn("[QuestionHandler] Failed to send detached question notice", { formID, error });
    });
}

/** Drops the question state and interaction and removes the active prompt message. */
async function releaseQuestion(
  api: Context["api"],
  scopeKey: string,
  chatId: number | undefined,
  reason: string,
): Promise<void> {
  const formID = questionManager.getRequestID(scopeKey);
  const activeMessageId = questionManager.getActiveMessageId(scopeKey);
  stopQuestionRepositioning(scopeKey);
  clearQuestionInteraction(reason, scopeKey);
  questionManager.clear(scopeKey);
  removeQuestionForm(scopeKey);

  if (chatId !== undefined && activeMessageId !== null) {
    await removeDismissedQuestionMessage(api, chatId, activeMessageId, formID);
  }
}

/**
 * For a detached question: when the text is not a valid answer to the current field, drops the
 * question so the caller can forward the text as a regular prompt. Returns true when dropped.
 */
export async function releaseDetachedQuestionForText(ctx: Context, text: string): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  if (!questionManager.isDetached(scopeKey)) {
    return false;
  }

  const question = questionManager.getCurrentQuestion(scopeKey);
  if (question && !(isV2FormQuestion(question) && parseFormAnswer(question, text, []) === undefined)) {
    return false;
  }

  await releaseQuestion(ctx.api, scopeKey, ctx.chat?.id, INTERACTION_CLEAR_REASON.QUESTION_CANCELLED);
  return true;
}

async function removeDismissedQuestionMessage(
  api: Context["api"],
  chatId: number,
  messageId: number,
  formID: string | null,
): Promise<void> {
  try {
    await api.deleteMessage(chatId, messageId);
  } catch (deleteError) {
    logger.debug("[QuestionHandler] Failed to delete dismissed question message", {
      formID,
      messageId,
      error: deleteError,
    });
    try {
      await api.editMessageReplyMarkup(chatId, messageId, { reply_markup: { inline_keyboard: [] } });
    } catch (editError) {
      logger.debug("[QuestionHandler] Failed to remove keyboard from dismissed question message", {
        formID,
        messageId,
        error: editError,
      });
    }
  }
}

function isActiveFormQuestion(question: Question, scopeKey: string): boolean {
  return question.when?.every((condition) => {
    const dependency = questionManager.getQuestions(scopeKey).findIndex((candidate) => candidate.key === condition.key);
    const answer = dependency < 0 ? undefined : questionManager.getFormAnswer(dependency, scopeKey);
    return condition.op === "eq" ? answer === condition.value : answer !== condition.value;
  }) ?? true;
}

function formatQuestionText(
  question: Question,
  scopeKey: string,
): string {
  const currentIndex = questionManager.getCurrentIndex(scopeKey);
  const totalQuestions = questionManager.getTotalQuestions(scopeKey);
  const progressText = totalQuestions > 0 ? `${currentIndex + 1}/${totalQuestions}` : "";

  const headerTitle = [progressText, question.header].filter(Boolean).join(" ");
  const header = headerTitle ? `${headerTitle}\n\n` : "";
  const multiple = question.multiple ? t("question.multi_hint") : "";
  const placeholder = question.placeholder ? `\n\n${question.placeholder}` : "";
  const detached = questionManager.isDetached(scopeKey) ? `\n\n${t("question.detached_notice")}` : "";
  const options = question.type === "boolean" ? BOOLEAN_OPTIONS : question.options;
  const useNumberedOptions = options.some((option) =>
    getUntruncatedButtonText(option.label, option.description, "").length > MAX_BUTTON_LENGTH,
  );
  const optionList = useNumberedOptions
    ? `\n\n${options.map((option, index) => `${index + 1}. ${option.label}${option.description ? ` - ${option.description}` : ""}`).join("\n")}`
    : "";
  const text = `${header}${question.question}${optionList}${placeholder}${multiple}${detached}`;
  return text.length > MAX_QUESTION_TEXT_LENGTH
    ? `${text.slice(0, MAX_QUESTION_TEXT_LENGTH - 1)}…`
    : text;
}

function buildQuestionKeyboard(
  question: { options: Array<{ label: string; description: string }>; multiple?: boolean; type?: Question["type"]; protocol?: Question["protocol"]; required?: boolean; custom?: boolean },
  selectedOptions: Set<number>,
  scopeKey: string,
): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const questionIndex = questionManager.getCurrentIndex(scopeKey);

  const options = question.type === "boolean" ? BOOLEAN_OPTIONS : question.options;
  const buttonLabels = getDistinctButtonLabels(options);
  const ordinaryButtonTexts = options.map((option, index) => {
    const icon = selectedOptions.has(index) ? "✅ " : "";
    return formatButtonText(buttonLabels[index] ?? option.label, option.description, icon);
  });
  const useNumberedOptions = options.some((option) =>
    getUntruncatedButtonText(option.label, option.description, "").length > MAX_BUTTON_LENGTH,
  );
  options.forEach((option, index) => {
    const isSelected = selectedOptions.has(index);
    const buttonText = useNumberedOptions
      ? `${isSelected ? "✅ " : ""}${index + 1}`
      : ordinaryButtonTexts[index] ?? formatButtonText(buttonLabels[index] ?? option.label, option.description, "");
    keyboard.text(buttonText, `question:select:${questionIndex}:${index}`).row();
  });

  if (question.multiple) {
    keyboard.text(t("question.button.submit"), `question:submit:${questionIndex}`).row();
  }

  if (isOptionalV2Scalar(question)) {
    keyboard.text(t("question.button.skip"), `question:skip:${questionIndex}`).row();
  }

  if (!isV2FormQuestion(question) || (!question.multiple && (question.options.length === 0 || question.custom === true))) {
    keyboard.text(t("question.button.custom"), `question:custom:${questionIndex}`).row();
  }
  keyboard.text(t("question.button.cancel"), `question:cancel:${questionIndex}`);
  return keyboard;
}

function getDistinctButtonLabels(options: readonly { readonly label: string }[]): string[] {
  const truncatedLabels = options.map((option) => truncateButtonLabel(option.label));
  return truncatedLabels.map((label, index) =>
    truncatedLabels.filter((candidate) => candidate === label).length > 1
      ? `${label.slice(0, MAX_BUTTON_LENGTH - 6)}… (${index + 1})`
      : label,
  );
}

function truncateButtonLabel(label: string): string {
  return label.length > MAX_BUTTON_LENGTH
    ? `${label.slice(0, MAX_BUTTON_LENGTH - 3)}...`
    : label;
}

function formatButtonText(label: string, description: string, icon: string): string {
  const text = getUntruncatedButtonText(label, description, icon);

  if (text.length > MAX_BUTTON_LENGTH) {
    return text.substring(0, MAX_BUTTON_LENGTH - 3) + "...";
  }

  return text;
}

function getUntruncatedButtonText(label: string, description: string, icon: string): string {
  let text = `${icon}${label}`;
  if (description && icon === "") {
    text += ` - ${description}`;
  }
  return text;
}

function formatAnswersSummary(answers: Array<{ question: string; answer: string }>): string {
  let summary = t("question.summary.title");

  answers.forEach((item, index) => {
    summary += t("question.summary.question", {
      index: index + 1,
      question: item.question,
    });
    summary += t("question.summary.answer", { answer: item.answer });
  });

  return summary;
}
