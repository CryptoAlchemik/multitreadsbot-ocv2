import type { InlineKeyboard } from "grammy";
import { buildThinkingMessage, hasOnlyThinkingLine } from "../utils/thinking-message.js";
import { logger } from "../../utils/logger.js";
import type { TelegramTextFormat } from "../utils/telegram-text.js";
import type { TelegramRenderedPart } from "../../telegram/render/types.js";
import {
  getTelegramRetryAfterMs,
  isTelegramMessageNotEditableError,
} from "../utils/send-with-markdown-fallback.js";
import {
  defaultSessionRoute,
  sessionRouteKey,
  type SessionRoute,
} from "../../session/route.js";

const DEFAULT_THROTTLE_MS = 1000;
const TELEGRAM_MESSAGE_LIMIT = 4096;
const THINKING_PREFIX = "__thinking__";
const MAX_REPLACEABLE_SERVICE_LENGTH = 3500;

interface LiveStreamOptions {
  sendText: (
    sessionRoute: SessionRoute | string,
    text: string,
    format?: TelegramTextFormat,
    includeKeyboard?: boolean,
  ) => Promise<number | null>;
  editText: (
    sessionRoute: SessionRoute | string,
    messageId: number,
    text: string,
    format?: TelegramTextFormat,
    includeKeyboard?: boolean,
    rawFallbackText?: string,
  ) => Promise<void>;
  editRenderedPart?: (
    sessionRoute: SessionRoute | string,
    messageId: number,
    part: TelegramRenderedPart,
    includeKeyboard?: boolean,
    inlineKeyboard?: InlineKeyboard,
  ) => Promise<void>;
  deleteText?: (sessionRoute: SessionRoute | string, messageId: number) => Promise<void>;
  throttleMs?: number;
}

interface AssistantEntry {
  kind: "assistant";
  messageId: string;
  text: string;
  startOffset: number;
  endOffset: number;
}

interface ServiceEntry {
  kind: "service";
  text: string;
  replaceKey?: string;
}

type StreamEntry = AssistantEntry | ServiceEntry;

interface AssistantState {
  messageId: string | null;
  fullText: string;
  committedLength: number;
  replaySuppressionPrefix: string | null;
  archivedMessageIds: number[];
}

interface ServiceState {
  thinkingText: string | null;
  updates: string[];
}

interface SessionState {
  messageId: number | null;
  lastSentText: string;
  entries: StreamEntry[];
  assistant: AssistantState;
  service: ServiceState;
  sealedReplaceableEntries: Map<string, string>;
  /**
   * Previews sealed because the next assistant message started, keyed by OpenCode message ID. Each
   * holds the whole answer in one Telegram message, so its final delivery can edit it in place
   * instead of sending a second copy next to it.
   */
  sealedPreviews: Map<string, number>;
  terminal: boolean;
}

function renderEntries(entries: StreamEntry[]): string {
  return entries
    .map((entry) => entry.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n")
    .trim();
}

function splitLongText(text: string, limit: number): [string, string] {
  if (text.length <= limit) {
    return [text, ""];
  }

  let splitIndex = text.lastIndexOf("\n", limit);
  if (splitIndex <= 0 || splitIndex < Math.floor(limit * 0.5)) {
    splitIndex = limit;
  }

  const prefix = text.slice(0, splitIndex).trimEnd();
  const suffix = text.slice(splitIndex).replace(/^\n+/, "").trimStart();
  return [prefix, suffix];
}

function getTrimmedRange(
  text: string,
  baseOffset: number,
): { text: string; start: number; end: number } {
  const trimmedStart = text.trimStart();
  if (!trimmedStart) {
    return { text: "", start: baseOffset, end: baseOffset };
  }

  const leadingLength = text.length - trimmedStart.length;
  const trimmed = trimmedStart.trimEnd();
  const trailingLength = trimmedStart.length - trimmed.length;
  const start = baseOffset + leadingLength;
  const end = baseOffset + text.length - trailingLength;
  return {
    text: trimmed,
    start,
    end,
  };
}

function splitAssistantEntry(
  entry: AssistantEntry,
  limit: number,
): [AssistantEntry, AssistantEntry | null] {
  const [prefixSourceText, suffixSourceText] = splitLongText(entry.text, limit);
  if (!suffixSourceText) {
    return [entry, null];
  }

  const prefixRange = getTrimmedRange(prefixSourceText, entry.startOffset);
  const suffixBaseOffset = entry.endOffset - suffixSourceText.length;
  const suffixRange = getTrimmedRange(suffixSourceText, suffixBaseOffset);

  return [
    {
      kind: "assistant",
      messageId: entry.messageId,
      text: prefixRange.text,
      startOffset: prefixRange.start,
      endOffset: prefixRange.end,
    },
    {
      kind: "assistant",
      messageId: entry.messageId,
      text: suffixRange.text,
      startOffset: suffixRange.start,
      endOffset: suffixRange.end,
    },
  ];
}

function splitServiceEntry(
  entry: ServiceEntry,
  limit: number,
): [ServiceEntry, ServiceEntry | null] {
  const [prefixText, suffixText] = splitLongText(entry.text, limit);
  if (!suffixText) {
    return [entry, null];
  }

  return [
    {
      kind: "service",
      text: prefixText,
      replaceKey: entry.replaceKey,
    },
    {
      kind: "service",
      text: suffixText,
      replaceKey: entry.replaceKey,
    },
  ];
}

function splitEntriesForLimit(entries: StreamEntry[]): {
  sentEntries: StreamEntry[];
  remainingEntries: StreamEntry[];
} {
  const sentEntries: StreamEntry[] = [];

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const candidateText = renderEntries([...sentEntries, entry]);
    if (candidateText.length <= TELEGRAM_MESSAGE_LIMIT) {
      sentEntries.push(entry);
      continue;
    }

    if (sentEntries.length > 0) {
      return {
        sentEntries,
        remainingEntries: entries.slice(index),
      };
    }

    const [prefixEntry, suffixEntry] =
      entry.kind === "assistant"
        ? splitAssistantEntry(entry, TELEGRAM_MESSAGE_LIMIT)
        : splitServiceEntry(entry, TELEGRAM_MESSAGE_LIMIT);

    return {
      sentEntries: [prefixEntry],
      remainingEntries: suffixEntry
        ? [suffixEntry, ...entries.slice(index + 1)]
        : entries.slice(index + 1),
    };
  }

  return {
    sentEntries,
    remainingEntries: [],
  };
}

export class LiveStream {
  private readonly sendText;
  private readonly editText;
  private readonly editRenderedPart;
  private readonly deleteText;
  private readonly throttleMs: number;
  private readonly states = new Map<string, SessionState>();
  private readonly routes = new Map<string, SessionRoute>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly sessionTasks = new Map<string, Promise<void>>();

  constructor(options: LiveStreamOptions) {
    this.sendText = options.sendText;
    this.editText = options.editText;
    this.editRenderedPart = options.editRenderedPart;
    this.deleteText = options.deleteText;
    this.throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS;
  }

  async updateAssistant(
    sessionRoute: SessionRoute | string,
    assistantMessageId: string,
    text: string,
  ): Promise<void> {
    const normalizedText = text.trim();
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId || !assistantMessageId || !normalizedText) {
      return;
    }

    await this.breakAssistantBoundary(normalizedRoute, assistantMessageId);

    this.applyMutation(normalizedRoute, (state) => {
      this.syncAssistantEntry(state, assistantMessageId, normalizedText);
    });
  }

  async completeAssistant(
    sessionRoute: SessionRoute | string,
    assistantMessageId: string,
    text: string,
  ): Promise<void> {
    const normalizedText = text.trim();
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId || !assistantMessageId || !normalizedText) {
      return;
    }

    // A different assistant message starts a new preview. Seal the previous preview first, so
    // its text is sent on its own and is not joined with the new message by renderEntries.
    const routeKey = sessionRouteKey(normalizedRoute);
    const previous = this.states.get(routeKey);
    if (previous?.assistant.messageId && previous.assistant.messageId !== assistantMessageId) {
      await this.flushSession(normalizedRoute);
      const sealedPreview = this.wholeAnswerPreview(previous);
      await this.sealCurrentMessage(normalizedRoute, false, false);
      if (sealedPreview) {
        previous.sealedPreviews.set(sealedPreview.assistantMessageId, sealedPreview.telegramMessageId);
      }
    }

    this.applyMutation(normalizedRoute, (state) => {
      this.syncAssistantEntry(state, assistantMessageId, normalizedText);
      if (state.assistant.messageId === assistantMessageId) {
        state.assistant.fullText = normalizedText;
      }
    });
  }

  showThinking(sessionRoute: SessionRoute | string, text: string): void {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId || !text.trim()) {
      return;
    }

    this.applyMutation(normalizedRoute, (state) => {
      state.service.thinkingText = text.trim();
      this.syncThinkingEntry(state);
    });
  }

  pushServiceUpdate(sessionRoute: SessionRoute | string, text: string): void {
    const normalizedText = text.trim();
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId || !normalizedText) {
      return;
    }

    this.applyMutation(normalizedRoute, (state) => {
      if (state.service.updates[state.service.updates.length - 1] !== normalizedText) {
        state.service.updates.push(normalizedText);
      }

      state.entries.push({ kind: "service", text: normalizedText });
    });
  }

  replaceServiceByPrefix(sessionRoute: SessionRoute | string, prefix: string, text: string): void {
    const normalizedPrefix = prefix.trim();
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId || !normalizedPrefix) {
      return;
    }

    this.applyMutation(normalizedRoute, (state) => {
      const existingEntry = state.entries.find(
        (entry) => entry.kind === "service" && entry.replaceKey === normalizedPrefix,
      );
      state.service.updates = state.service.updates.filter(
        (update) => !update.startsWith(normalizedPrefix) && update !== existingEntry?.text,
      );

      let normalizedText = text.trim();
      const sealedText = state.sealedReplaceableEntries.get(normalizedPrefix);
      if (sealedText && normalizedText.startsWith(`${sealedText}\n\n`)) {
        normalizedText = normalizedText.slice(sealedText.length + 2).trim();
      }
      const existingIndex = state.entries.findIndex(
        (entry) => entry.kind === "service" && entry.replaceKey === normalizedPrefix,
      );

      const truncatedText =
        normalizedText.length > MAX_REPLACEABLE_SERVICE_LENGTH
          ? `${normalizedText.slice(0, MAX_REPLACEABLE_SERVICE_LENGTH - 3)}...`
          : normalizedText;

      if (!normalizedText) {
        if (existingIndex >= 0) {
          state.entries.splice(existingIndex, 1);
        }
        return;
      }

      state.service.updates.push(truncatedText);
      const nextEntry: ServiceEntry = {
        kind: "service",
        text: truncatedText,
        replaceKey: normalizedPrefix,
      };

      if (existingIndex >= 0) {
        state.entries[existingIndex] = nextEntry;
      } else {
        state.entries.push(nextEntry);
      }
    });
  }

  async clearThinkingOnlySession(sessionRoute: SessionRoute | string): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const state = this.states.get(sessionRouteKey(normalizedRoute));
    if (!state || !hasOnlyThinkingLine(state.service.thinkingText, state.service.updates)) {
      return;
    }

    this.applyMutation(normalizedRoute, (nextState) => {
      nextState.service.thinkingText = null;
      this.syncThinkingEntry(nextState);
    });
  }

  async sealCurrentMessage(
    sessionRoute: SessionRoute | string,
    resetAssistantState: boolean = false,
    suppressAssistantReplay: boolean = false,
  ): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    const state = this.states.get(routeKey);
    if (!state) {
      return;
    }

    this.clearTimer(normalizedRoute);
    await this.enqueueTask(normalizedRoute, async () => {
      await this.flushSessionState(normalizedRoute);
    });

    const visibleAssistantText = state.entries
      .filter((entry): entry is AssistantEntry => entry.kind === "assistant")
      .map((entry) => entry.text)
      .join("\n\n")
      .trim();

    state.messageId = null;
    state.lastSentText = "";
    for (const entry of state.entries) {
      if (entry.kind === "service" && entry.replaceKey && !entry.replaceKey.startsWith("__tool__:")) {
        const previousText = state.sealedReplaceableEntries.get(entry.replaceKey);
        state.sealedReplaceableEntries.set(
          entry.replaceKey,
          previousText && !entry.text.startsWith(`${previousText}\n\n`)
            ? `${previousText}\n\n${entry.text}`
            : entry.text,
        );
      }
    }
    state.entries = [];
    state.service = { thinkingText: null, updates: [] };

    if (resetAssistantState) {
      state.sealedPreviews.clear();
      state.assistant = {
        messageId: null,
        fullText: "",
        committedLength: 0,
        replaySuppressionPrefix: null,
        archivedMessageIds: [],
      };
      return;
    }

    if (state.assistant.messageId) {
      state.assistant.committedLength = state.assistant.fullText.length;
    }

    state.assistant.replaySuppressionPrefix =
      suppressAssistantReplay && visibleAssistantText ? visibleAssistantText : null;
  }

  async breakServiceBoundary(sessionRoute: SessionRoute | string): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const state = this.states.get(sessionRouteKey(normalizedRoute));
    if (!state) {
      return;
    }

    const hasAssistantEntry = state.entries.some((entry) => entry.kind === "assistant");
    const hasServiceEntry = state.entries.some((entry) => entry.kind === "service");
    if (!hasAssistantEntry || hasServiceEntry) {
      return;
    }

    await this.sealCurrentMessage(normalizedRoute, false, true);
  }

  async breakAssistantBoundary(
    sessionRoute: SessionRoute | string,
    assistantMessageId: string,
  ): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const state = this.states.get(sessionRouteKey(normalizedRoute));
    if (!state) {
      return;
    }

    const hasServiceEntry = state.service.updates.length > 0;
    const hasAssistantEntry = state.entries.some((entry) => entry.kind === "assistant");
    if (!hasServiceEntry || hasAssistantEntry) {
      return;
    }

    if (state.assistant.messageId === assistantMessageId) {
      return;
    }

    await this.sealCurrentMessage(normalizedRoute, false, false);
  }

  async flushSession(sessionRoute: SessionRoute | string): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!this.states.has(sessionRouteKey(normalizedRoute))) {
      return;
    }

    this.clearTimer(normalizedRoute);
    await this.enqueueTask(normalizedRoute, async () => {
      await this.flushSessionState(normalizedRoute);
    });
  }

  getCurrentMessageId(sessionRoute: SessionRoute | string): number | null {
    const state = this.states.get(sessionRouteKey(this.normalizeRoute(sessionRoute)));
    return state?.messageId ?? null;
  }

  getLastDeliveredMessageIds(
    sessionRoute: SessionRoute | string,
    assistantMessageId?: string,
  ): readonly number[] {
    const state = this.states.get(sessionRouteKey(this.normalizeRoute(sessionRoute)));
    const sealedPreviewId =
      assistantMessageId === undefined ? undefined : state?.sealedPreviews.get(assistantMessageId);
    if (sealedPreviewId !== undefined) {
      return [sealedPreviewId];
    }
    return [...(state?.assistant.archivedMessageIds ?? []), ...(state?.messageId === null || state?.messageId === undefined ? [] : [state.messageId])];
  }

  async finalizeCurrentMessage(
    sessionRoute: SessionRoute | string,
    options: {
      /** OpenCode message being delivered; a stream that now holds another message is left alone. */
      assistantMessageId?: string;
      format: TelegramTextFormat;
      includeKeyboard: boolean;
      rawFallbackText?: string;
      renderedPart?: TelegramRenderedPart;
      inlineKeyboard?: InlineKeyboard;
    },
  ): Promise<boolean> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    const state = this.states.get(routeKey);
    const sealedPreviewId =
      options.assistantMessageId === undefined
        ? undefined
        : state?.sealedPreviews.get(options.assistantMessageId);
    const canEditSealed =
      (options.renderedPart !== undefined && this.editRenderedPart !== undefined) ||
      options.rawFallbackText !== undefined;
    if (state && options.assistantMessageId !== undefined && sealedPreviewId !== undefined && canEditSealed) {
      const assistantMessageId = options.assistantMessageId;
      return await this.enqueueTask(normalizedRoute, async () => {
        // The final text comes from the completion (renderedPart or its raw fallback), not from the
        // sealed preview, so a thinking line in the preview is dropped.
        // One attempt only: if the edit fails, the caller falls back to a full send.
        state.sealedPreviews.delete(assistantMessageId);
        await this.editFinal(normalizedRoute, sealedPreviewId, options, options.rawFallbackText ?? "", "raw");
        return true;
      });
    }
    if (!state || state.messageId === null) {
      return false;
    }

    this.clearTimer(normalizedRoute);
    return await this.enqueueTask(normalizedRoute, async () => {
      await this.flushSessionState(normalizedRoute);

      const latestState = this.states.get(routeKey);
      if (!latestState || latestState.messageId === null) {
        return false;
      }

      if (
        options.assistantMessageId !== undefined &&
        latestState.assistant.messageId !== null &&
        latestState.assistant.messageId !== options.assistantMessageId
      ) {
        return false;
      }

      const text = renderEntries(latestState.entries);
      if (!text) {
        return false;
      }

      if (
        !this.canUseAssistantFormat(latestState) ||
        latestState.assistant.archivedMessageIds.length > 0
      ) {
        return false;
      }

      await this.editFinal(normalizedRoute, latestState.messageId, options, text);
      latestState.lastSentText = text;
      latestState.assistant.archivedMessageIds = [...latestState.assistant.archivedMessageIds, latestState.messageId];
      latestState.messageId = null;
      latestState.lastSentText = "";
      latestState.entries = [];
      latestState.service = { thinkingText: null, updates: [] };
      latestState.sealedReplaceableEntries.clear();
      latestState.assistant = {
        messageId: null,
        fullText: "",
        committedLength: 0,
        replaySuppressionPrefix: null,
        archivedMessageIds: [],
      };
      return true;
    });
  }

  /**
   * The preview being sealed for a new assistant message, if it shows that whole answer in one
   * Telegram message (an optional thinking line aside). Rolled or tool-annotated previews are not
   * finalized in place: their service lines would be lost.
   */
  private wholeAnswerPreview(
    state: SessionState,
  ): { assistantMessageId: string; telegramMessageId: number } | null {
    const assistantMessageId = state.assistant.messageId;
    if (state.messageId === null || !assistantMessageId || state.assistant.archivedMessageIds.length > 0) {
      return null;
    }
    const assistantEntries = state.entries.filter((entry) => entry.kind === "assistant");
    const otherEntries = state.entries.filter((entry) => entry.kind !== "assistant");
    const [entry] = assistantEntries;
    if (
      assistantEntries.length !== 1 ||
      entry?.kind !== "assistant" ||
      entry.messageId !== assistantMessageId ||
      entry.startOffset !== 0 ||
      entry.text.trim() !== state.assistant.fullText.trim() ||
      state.lastSentText !== renderEntries(state.entries) ||
      otherEntries.some((other) => other.kind !== "service" || other.replaceKey !== THINKING_PREFIX)
    ) {
      return null;
    }
    return { assistantMessageId, telegramMessageId: state.messageId };
  }

  private async editFinal(
    sessionRoute: SessionRoute,
    telegramMessageId: number,
    options: {
      format: TelegramTextFormat;
      includeKeyboard: boolean;
      rawFallbackText?: string;
      renderedPart?: TelegramRenderedPart;
      inlineKeyboard?: InlineKeyboard;
    },
    text: string,
    format: TelegramTextFormat = options.format,
  ): Promise<void> {
    if (options.renderedPart && this.editRenderedPart) {
      await this.editRenderedPart(
        this.callbackSessionRoute(sessionRoute),
        telegramMessageId,
        options.renderedPart,
        options.includeKeyboard,
        options.inlineKeyboard,
      );
      return;
    }
    await this.editText(
      this.callbackSessionRoute(sessionRoute),
      telegramMessageId,
      text,
      format,
      options.includeKeyboard,
      options.rawFallbackText,
    );
  }

  /**
   * Deletes a stream message during final cleanup. Telegram refuses to delete messages that are too
   * old or already gone (400); the leftover is harmless and must not fail final delivery, or the
   * next prompt would be cancelled over an already-finished message. Other errors still throw.
   */
  private async deleteForCleanup(sessionRoute: SessionRoute, messageId: number): Promise<void> {
    if (!this.deleteText) {
      return;
    }
    try {
      await this.deleteText(this.callbackSessionRoute(sessionRoute), messageId);
    } catch (error) {
      const description = String(Reflect.get(Object(error), "description") ?? "").toLowerCase();
      const notDeletable =
        Reflect.get(Object(error), "error_code") === 400 &&
        (description.includes("message can't be deleted") ||
          description.includes("message to delete not found"));
      if (!notDeletable) throw error;
      logger.warn("[LiveStream] Stream message is no longer deletable; leaving it as is", {
        sessionRoute,
        messageId,
        operation: "cleanup_after_final_delivery",
      });
    }
  }

  async cleanupAfterFinalDelivery(sessionRoute: SessionRoute | string): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    const state = this.states.get(routeKey);
    if (!state) {
      return;
    }

    this.clearTimer(normalizedRoute);
    await this.enqueueTask(normalizedRoute, async () => {
      await this.flushSessionState(normalizedRoute);

      const latestState = this.states.get(routeKey);
      if (!latestState || latestState.messageId === null) {
        if (latestState && this.deleteText) {
          for (const archivedMessageId of latestState.assistant.archivedMessageIds) {
            await this.deleteForCleanup(normalizedRoute, archivedMessageId);
          }
          latestState.assistant.archivedMessageIds = [];
        }
        return;
      }

      if (this.deleteText) {
        for (const archivedMessageId of latestState.assistant.archivedMessageIds) {
          await this.deleteForCleanup(normalizedRoute, archivedMessageId);
        }
      }
      latestState.assistant.archivedMessageIds = [];

      const hasAssistantEntry = latestState.entries.some((entry) => entry.kind === "assistant");
      if (!hasAssistantEntry) {
        return;
      }

      const remainingEntries = latestState.entries.filter((entry) => entry.kind !== "assistant");
      const remainingText = renderEntries(remainingEntries);

      if (!remainingText) {
        await this.deleteForCleanup(normalizedRoute, latestState.messageId);
        latestState.messageId = null;
        latestState.lastSentText = "";
        latestState.entries = [];
        return;
      }

      if (latestState.lastSentText !== remainingText) {
        try {
          await this.editText(
            this.callbackSessionRoute(normalizedRoute),
            latestState.messageId,
            remainingText,
            "raw",
            false,
          );
          latestState.lastSentText = remainingText;
        } catch (error) {
          // Telegram no longer lets us edit the streamed preview (for example after 48 hours or
          // after a rollover). The assistant text is delivered by its own completion path, so
          // the stale preview is left as is. Skipping the edit must not fail final delivery, or
          // the next prompt would be cancelled over an already-finished message.
          if (!isTelegramMessageNotEditableError(error)) throw error;
          logger.warn("[LiveStream] Stream preview is no longer editable; leaving it as is", {
            sessionRoute: normalizedRoute,
            messageId: latestState.messageId,
            operation: "cleanup_after_final_delivery",
          });
        }
      }

      latestState.entries = remainingEntries;
      latestState.assistant = {
        messageId: null,
        fullText: "",
        committedLength: 0,
        replaySuppressionPrefix: latestState.assistant.replaySuppressionPrefix,
        archivedMessageIds: [],
      };
    });
  }

  async clearSession(sessionRoute: SessionRoute | string, reason: string): Promise<void> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    if (!this.states.has(routeKey)) {
      return;
    }

    logger.debug(`[LiveStream] Clearing session state: session=${normalizedRoute.sessionId}, reason=${reason}`);
    this.clearTimer(normalizedRoute);
    await this.enqueueTask(normalizedRoute, async () => undefined);
    this.states.delete(routeKey);
    this.routes.delete(routeKey);
  }

  async clearAll(reason: string): Promise<void> {
    for (const routeKey of Array.from(this.states.keys())) {
      const route = this.routes.get(routeKey);
      if (route) {
        await this.clearSession(route, reason);
      }
    }
  }

  private getOrCreateState(sessionRoute: SessionRoute): SessionState {
    const routeKey = sessionRouteKey(sessionRoute);
    const existing = this.states.get(routeKey);
    if (existing) {
      return existing;
    }

    const state: SessionState = {
      messageId: null,
      lastSentText: "",
      entries: [],
      assistant: {
        messageId: null,
        fullText: "",
        committedLength: 0,
        replaySuppressionPrefix: null,
        archivedMessageIds: [],
      },
      service: {
        thinkingText: null,
        updates: [],
      },
      sealedReplaceableEntries: new Map(),
      sealedPreviews: new Map(),
      terminal: false,
    };
    this.states.set(routeKey, state);
    this.routes.set(routeKey, sessionRoute);
    return state;
  }

  private syncAssistantEntry(
    state: SessionState,
    assistantMessageId: string,
    fullText: string,
  ): void {
    if (state.assistant.messageId !== assistantMessageId) {
      state.assistant = {
        messageId: assistantMessageId,
        fullText,
        committedLength: 0,
        replaySuppressionPrefix: state.assistant.replaySuppressionPrefix,
        archivedMessageIds: state.assistant.archivedMessageIds,
      };
    } else {
      state.assistant.fullText = fullText;
    }

    if (state.assistant.committedLength > fullText.length) {
      state.assistant.committedLength = 0;
    }

    const rawSuffix = fullText.slice(state.assistant.committedLength);
    const visibleRange = getTrimmedRange(rawSuffix, state.assistant.committedLength);
    const existingIndex = state.entries.findIndex(
      (entry) => entry.kind === "assistant" && entry.messageId === assistantMessageId,
    );

    if (!visibleRange.text) {
      if (existingIndex >= 0) {
        state.entries.splice(existingIndex, 1);
      }
      return;
    }

    const nextEntry: AssistantEntry = {
      kind: "assistant",
      messageId: assistantMessageId,
      text: visibleRange.text,
      startOffset: visibleRange.start,
      endOffset: visibleRange.end,
    };

    const suppressionPrefix = state.assistant.replaySuppressionPrefix;
    // A replay repeats the sealed text and continues after a paragraph break. A different message
    // that merely begins with the same words ("Done." / "Done. Next step") is not a replay, so its
    // head must stay.
    if (
      suppressionPrefix &&
      nextEntry.text.startsWith(suppressionPrefix) &&
      /^(?:[ \t]*\r?\n|$)/.test(nextEntry.text.slice(suppressionPrefix.length))
    ) {
      const trimmedText = nextEntry.text.slice(suppressionPrefix.length).trimStart();
      const consumedChars = nextEntry.text.length - trimmedText.length;
      state.assistant.replaySuppressionPrefix = null;

      if (!trimmedText) {
        if (existingIndex >= 0) {
          state.entries.splice(existingIndex, 1);
        }
        return;
      }

      nextEntry.text = trimmedText;
      nextEntry.startOffset += consumedChars;
    }

    if (existingIndex >= 0) {
      state.entries[existingIndex] = nextEntry;
      return;
    }

    state.entries.push(nextEntry);
  }

  private syncThinkingEntry(state: SessionState): void {
    const thinkingText = buildThinkingMessage(state.service.thinkingText, []);
    const existingIndex = state.entries.findIndex(
      (entry) => entry.kind === "service" && entry.replaceKey === THINKING_PREFIX,
    );

    if (!thinkingText) {
      if (existingIndex >= 0) {
        state.entries.splice(existingIndex, 1);
      }
      return;
    }

    const nextEntry: ServiceEntry = {
      kind: "service",
      text: thinkingText,
      replaceKey: THINKING_PREFIX,
    };

    if (existingIndex >= 0) {
      state.entries[existingIndex] = nextEntry;
      return;
    }

    state.entries.push(nextEntry);
  }

  private applyMutation(sessionRoute: SessionRoute, mutate: (state: SessionState) => void): void {
    const state = this.getOrCreateState(sessionRoute);
    mutate(state);
    this.scheduleFlush(sessionRoute);
  }

  private clearTimer(sessionRoute: SessionRoute): void {
    const routeKey = sessionRouteKey(sessionRoute);
    const timer = this.timers.get(routeKey);
    if (!timer) {
      return;
    }

    clearTimeout(timer);
    this.timers.delete(routeKey);
  }

  private scheduleFlush(sessionRoute: SessionRoute): void {
    const routeKey = sessionRouteKey(sessionRoute);
    if (this.timers.has(routeKey)) {
      return;
    }

    const timer = setTimeout(() => {
      this.timers.delete(routeKey);
      void this.enqueueTask(sessionRoute, () => this.flushSessionState(sessionRoute));
    }, this.throttleMs);

    this.timers.set(routeKey, timer);
  }

  private scheduleRetryFlush(sessionRoute: SessionRoute, retryAfterMs: number): void {
    const routeKey = sessionRouteKey(sessionRoute);
    this.clearTimer(sessionRoute);

    const timer = setTimeout(() => {
      this.timers.delete(routeKey);
      void this.enqueueTask(sessionRoute, () => this.flushSessionState(sessionRoute));
    }, retryAfterMs);

    this.timers.set(routeKey, timer);
  }

  private enqueueTask<T>(sessionRoute: SessionRoute, task: () => Promise<T>): Promise<T> {
    const routeKey = sessionRouteKey(sessionRoute);
    const previousTask = this.sessionTasks.get(routeKey) ?? Promise.resolve();
    const nextTask = previousTask
      .catch(() => undefined)
      .then(task)
      .finally(() => {
        if (this.sessionTasks.get(routeKey) === nextTask) {
          this.sessionTasks.delete(routeKey);
        }
      });

    // The stored lane tail only orders later tasks; the caller gets nextTask and its error. Without
    // the rejection handler a failed task would also reject this tail with nobody listening.
    this.sessionTasks.set(
      routeKey,
      nextTask.then(
        () => undefined,
        () => undefined,
      ),
    );
    return nextTask;
  }

  private commitAssistantProgress(state: SessionState, sentEntries: StreamEntry[]): void {
    for (const entry of sentEntries) {
      if (entry.kind !== "assistant") {
        continue;
      }

      if (state.assistant.messageId !== entry.messageId) {
        continue;
      }

      state.assistant.committedLength = Math.min(state.assistant.fullText.length, entry.endOffset);
    }
  }

  private canUseAssistantFormat(state: SessionState): boolean {
    return (
      state.entries.length === 1 &&
      state.entries[0]?.kind === "assistant" &&
      state.entries[0].messageId === state.assistant.messageId
    );
  }

  private async flushSessionState(sessionRoute: SessionRoute): Promise<void> {
    const routeKey = sessionRouteKey(sessionRoute);
    const state = this.states.get(routeKey);
    if (!state || state.terminal) {
      return;
    }

    while (true) {
      const text = renderEntries(state.entries);
      if (!text) {
        return;
      }

      if (text.length <= TELEGRAM_MESSAGE_LIMIT) {
        if (state.messageId === null) {
          try {
            const messageId = await this.sendText(
              this.callbackSessionRoute(sessionRoute),
              text,
              "raw",
              state.entries.some(
                (entry) => entry.kind === "assistant" && entry.messageId === state.assistant.messageId,
              ),
            );
            if (messageId === null) {
              return;
            }

            state.messageId = messageId;
            state.lastSentText = text;
            return;
          } catch (error) {
            const retryAfterMs = getTelegramRetryAfterMs(error);
            if (retryAfterMs) {
              logger.info(
                `[LiveStream] Telegram rate limit; retrying stream send in ${retryAfterMs}ms`,
                {
                  sessionRoute,
                },
              );
              this.scheduleRetryFlush(sessionRoute, retryAfterMs + 100);
              return;
            }

            logger.warn("[LiveStream] Failed to send stream message", { sessionRoute, error });
            return;
          }
        }

        if (state.lastSentText === text) {
          return;
        }

        try {
          await this.editText(this.callbackSessionRoute(sessionRoute), state.messageId, text, "raw", false);
          state.lastSentText = text;
        } catch (error) {
          const retryAfterMs = getTelegramRetryAfterMs(error);
          if (retryAfterMs) {
            logger.info(
              `[LiveStream] Telegram rate limit; retrying stream edit in ${retryAfterMs}ms`,
              {
                  sessionRoute,
              },
            );
              this.scheduleRetryFlush(sessionRoute, retryAfterMs + 100);
            return;
          }

          logger.warn("[LiveStream] Failed to edit stream message", { sessionRoute, error });
          if (isTelegramMessageNotEditableError(error)) {
            const description =
              error && typeof error === "object" ? Reflect.get(error, "description") : undefined;
            if (typeof description === "string" && description.toLowerCase().includes("message to edit not found")) {
              state.messageId = null;
              state.lastSentText = "";
            } else if (text.startsWith(state.lastSentText)) {
              const previousText = state.lastSentText;
              const suffix = text.slice(previousText.length);
              if (!suffix) {
                return;
              }
              try {
                const messageId = await this.sendText(
                  this.callbackSessionRoute(sessionRoute),
                  suffix,
                  "raw",
                  true,
                );
                if (messageId !== null) {
                  state.messageId = messageId;
                  state.lastSentText = text;
                }
              } catch (sendError) {
                logger.warn("[LiveStream] Failed to recover non-editable stream message", {
                  sessionRoute,
                  messageId: state.messageId,
                  error: sendError,
                });
                state.terminal = true;
                state.messageId = null;
              }
            } else {
              logger.warn("[LiveStream] Cannot safely recover non-editable stream message", {
                sessionRoute,
                messageId: state.messageId,
              });
              state.lastSentText = "";
              state.messageId = null;
              state.terminal = true;
            }
          }
        }
        return;
      }

      const { sentEntries, remainingEntries } = splitEntriesForLimit(state.entries);
      const prefixText = renderEntries(sentEntries);
      if (!prefixText) {
        return;
      }

      try {
        if (state.messageId === null) {
          const messageId = await this.sendText(
            this.callbackSessionRoute(sessionRoute),
            prefixText,
            "raw",
            sentEntries.some(
              (entry) => entry.kind === "assistant" && entry.messageId === state.assistant.messageId,
            ),
          );
          if (messageId === null) {
            return;
          }

          state.messageId = messageId;
        } else if (state.lastSentText !== prefixText) {
          await this.editText(this.callbackSessionRoute(sessionRoute), state.messageId, prefixText, "raw", false);
        }
      } catch (error) {
        const retryAfterMs = getTelegramRetryAfterMs(error);
        if (retryAfterMs) {
          logger.info(
            `[LiveStream] Telegram rate limit; retrying rolled stream sync in ${retryAfterMs}ms`,
            {
                sessionRoute,
            },
          );
            this.scheduleRetryFlush(sessionRoute, retryAfterMs + 100);
          return;
        }

        logger.warn("[LiveStream] Failed to sync rolled stream message", { sessionRoute, error });
        return;
      }

      state.lastSentText = prefixText;
      this.commitAssistantProgress(state, sentEntries);
      if (
        state.messageId !== null &&
        sentEntries.some((entry) => entry.kind === "assistant") &&
        !state.assistant.archivedMessageIds.includes(state.messageId)
      ) {
        state.assistant.archivedMessageIds.push(state.messageId);
      }
      state.messageId = null;
      state.lastSentText = "";
      state.entries = remainingEntries;
    }
  }

  private normalizeRoute(sessionRoute: SessionRoute | string): SessionRoute {
    return typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  }

  private callbackSessionRoute(sessionRoute: SessionRoute): SessionRoute | string {
    return sessionRoute.serverId === "default" ? sessionRoute.sessionId : sessionRoute;
  }
}
