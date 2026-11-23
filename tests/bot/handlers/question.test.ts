import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { questionManager } from "../../../src/question/manager.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import {
  dismissQuestionRequest,
  handleQuestionCallback,
  handleQuestionTextAnswer,
  noteQuestionTopicMessage,
  releaseDetachedQuestionForText,
  setQuestionPromptDeps,
  showCurrentQuestion,
  wasQuestionClosed,
} from "../../../src/bot/handlers/question.js";
import type { Question } from "../../../src/question/types.js";
import type { SessionRoute } from "../../../src/session/route.js";
import { t } from "../../../src/i18n/index.js";
import { clearAllInteractionState } from "../../../src/interaction/cleanup.js";

const mocked = vi.hoisted(() => ({
  formReplyMock: vi.fn(() => Promise.resolve()),
  getClientForServerMock: vi.fn(),
  processUserPromptMock: vi.fn(),
}));

vi.mock("../../../src/bot/handlers/prompt.js", () => ({
  processUserPrompt: mocked.processUserPromptMock,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getCurrentProject: vi.fn(() => ({ worktree: "/tmp/project" })),
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: vi.fn(() => null),
}));

vi.mock("../../../src/opencode/client.js", () => ({
  opencodeClient: {},
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: mocked.getClientForServerMock,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    clear: vi.fn(),
    stopTypingIndicator: vi.fn(),
  },
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: ({
    task,
    onSuccess,
    onError,
  }: {
    task: () => Promise<unknown>;
    onSuccess?: (value: unknown) => void;
    onError?: (error: unknown) => void;
  }) => {
    void task()
      .then((value) => onSuccess?.(value))
      .catch((error) => onError?.(error));
  },
}));

const QUESTION_ONE: Question = {
  header: "Q1",
  question: "Pick one",
  options: [
    { label: "Yes", description: "accept" },
    { label: "No", description: "decline" },
  ],
};

const QUESTION_TWO: Question = {
  header: "Q2",
  question: "Second question",
  options: [
    { label: "Alpha", description: "first" },
    { label: "Beta", description: "second" },
  ],
};

const MULTIPLE_QUESTION: Question = {
  header: "Q multi",
  question: "Pick multiple",
  multiple: true,
  options: [
    { label: "One", description: "1" },
    { label: "Two", description: "2" },
  ],
};

const ORIGINATING_ROUTE: SessionRoute = {
  serverId: "server-origin",
  sessionId: "session-origin",
};

function createApi(sendMessageIds: number[]): Context["api"] {
  let index = 0;

  return {
    sendMessage: vi.fn().mockImplementation(async () => {
      const messageId = sendMessageIds[index] ?? sendMessageIds[sendMessageIds.length - 1] ?? 1;
      index += 1;
      return { message_id: messageId };
    }),
    deleteMessage: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
  } as unknown as Context["api"];
}

function createCallbackContext(
  data: string,
  messageId: number,
  api: Context["api"],
  threadId?: number,
): Context {
  return {
    chat: { id: 123 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
        ...(typeof threadId === "number" ? { message_thread_id: threadId } : {}),
      },
    } as Context["callbackQuery"],
    api,
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function createTextContext(text: string, api: Context["api"]): Context {
  return {
    chat: { id: 123 },
    message: {
      text,
    } as Context["message"],
    api,
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function createScopedTextContext(text: string, api: Context["api"], threadId: number): Context {
  return {
    chat: { id: 123 },
    message: { text, message_thread_id: threadId, is_topic_message: true },
    api,
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("bot/handlers/question", () => {
  beforeEach(() => {
    questionManager.clear();
    interactionManager.clear("test_setup");
    mocked.formReplyMock.mockReset();
    mocked.formReplyMock.mockResolvedValue(undefined);
    mocked.processUserPromptMock.mockReset();
    mocked.processUserPromptMock.mockResolvedValue(true);
    setQuestionPromptDeps({ bot: {} as never, ensureEventSubscription: vi.fn() });
    mocked.getClientForServerMock.mockReset();
    mocked.getClientForServerMock.mockResolvedValue({
      serverId: "server-alt",
      client: { session: { form: { reply: mocked.formReplyMock } } },
    });
  });

  it("keeps short option message and buttons unchanged", async () => {
    const api = createApi([701]);
    questionManager.startQuestions([QUESTION_ONE], "req-short-options");

    await showCurrentQuestion(api, 123, "global", null);

    const [, text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];
    expect(text).toBe("1/1 Q1\n\nPick one");
    expect(options?.reply_markup).toMatchObject({
      inline_keyboard: [
        [{ text: "Yes - accept", callback_data: "question:select:0:0" }],
        [{ text: "No - decline", callback_data: "question:select:0:1" }],
        [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
        [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
      ],
    });
  });

  it("lists every full option and numbers all controls when one display is long", async () => {
    const longLabel = "A long option label that exceeds the ordinary button display threshold";
    const longDescription = "Full explanatory description that must remain visible after the label";
    const question: Question = {
      header: "Long choices",
      question: "Choose carefully",
      options: [
        { label: "Short", description: "brief" },
        { label: longLabel, description: longDescription },
      ],
    };
    const api = createApi([702]);
    questionManager.startQuestions([question], "req-long-options");

    await showCurrentQuestion(api, 123, "global", null);

    const [, text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];
    expect(text).toBe(
      `1/1 Long choices\n\nChoose carefully\n\n1. Short - brief\n2. ${longLabel} - ${longDescription}`,
    );
    expect(options?.reply_markup).toMatchObject({
      inline_keyboard: [
        [{ text: "1", callback_data: "question:select:0:0" }],
        [{ text: "2", callback_data: "question:select:0:1" }],
        [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
        [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
      ],
    });
  });

  it("maps numbered long option 2 to its existing index and submitted value", async () => {
    const question: Question = {
      header: "Long value",
      question: "Choose a value",
      protocol: "value",
      type: "string",
      key: "choice",
      required: true,
      options: [
        { label: "Short", description: "brief", value: "short-value" },
        {
          label: "A long option label that exceeds the ordinary button display threshold",
          description: "Full explanatory description that must remain visible after the label",
          value: "original-long-value",
        },
      ],
    };
    const api = createApi([703]);
    questionManager.startQuestions([question], "req-long-value", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:1", 703, api));

    expect(mocked.formReplyMock).toHaveBeenCalledWith(
      {
        sessionID: "session-origin",
        formID: "req-long-value",
        answer: { choice: "original-long-value" },
      },
      expect.anything(),
    );
  });

  it("keeps a 60-character option in ordinary layout after selection", async () => {
    const question: Question = {
      header: "Boundary",
      question: "Choose",
      multiple: true,
      options: [
        { label: "x".repeat(60), description: "" },
        { label: "Other", description: "short" },
      ],
    };
    const api = createApi([706]);
    questionManager.startQuestions([question], "req-boundary-options");
    await showCurrentQuestion(api, 123, "global", null);

    const ctx = createCallbackContext("question:select:0:0", 706, api);
    await handleQuestionCallback(ctx);

    const editedMarkup = vi.mocked(ctx.editMessageText).mock.calls[0]?.[1]?.reply_markup;
    expect(editedMarkup).toMatchObject({
      inline_keyboard: [
        [{ text: `✅ ${"x".repeat(55)}...`, callback_data: "question:select:0:0" }],
        [{ text: "Other - short", callback_data: "question:select:0:1" }],
        [{ text: t("question.button.submit"), callback_data: "question:submit:0" }],
        [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
        [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
      ],
    });
  });

  it("toggles numbered multi-select options by index and submits original values", async () => {
    const question: Question = {
      header: "Multi long",
      question: "Choose all that apply",
      protocol: "value",
      type: "multiselect",
      key: "choices",
      required: true,
      multiple: true,
      options: [
        { label: "First", description: "short", value: "first-value" },
        {
          label: "Second option with a label long enough to exceed sixty characters in ordinary display",
          description: "Full second description",
          value: "second-value",
        },
      ],
    };
    const api = createApi([704]);
    const scopeKey = "123:900";
    questionManager.startQuestions([question], "req-multi-long", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, 900);

    const selectSecond = createCallbackContext("question:select:0:1", 704, api, 900);
    await handleQuestionCallback(selectSecond);
    expect(questionManager.getSelectedOptions(0, scopeKey)).toEqual(new Set([1]));
    const secondSelectionMarkup = vi.mocked(selectSecond.editMessageText).mock.calls[0]?.[1]?.reply_markup;
    expect(secondSelectionMarkup?.inline_keyboard.slice(0, 2)).toMatchObject([
        [{ text: "1", callback_data: "question:select:0:0" }],
        [{ text: "✅ 2", callback_data: "question:select:0:1" }],
    ]);

    const selectFirst = createCallbackContext("question:select:0:0", 704, api, 900);
    await handleQuestionCallback(selectFirst);
    expect(questionManager.getSelectedOptions(0, scopeKey)).toEqual(new Set([0, 1]));
    const bothSelectedMarkup = vi.mocked(selectFirst.editMessageText).mock.calls[0]?.[1]?.reply_markup;
    expect(bothSelectedMarkup?.inline_keyboard.slice(0, 2)).toMatchObject([
        [{ text: "✅ 1", callback_data: "question:select:0:0" }],
        [{ text: "✅ 2", callback_data: "question:select:0:1" }],
    ]);
    expect(questionManager.getCurrentIndex(scopeKey)).toBe(0);

    await handleQuestionCallback(createCallbackContext("question:select:0:1", 704, api, 900));
    expect(questionManager.getSelectedOptions(0, scopeKey)).toEqual(new Set([0]));
    await handleQuestionCallback(createCallbackContext("question:select:0:1", 704, api, 900));
    expect(questionManager.getSelectedOptions(0, scopeKey)).toEqual(new Set([0, 1]));
    await handleQuestionCallback(createCallbackContext("question:submit:0", 704, api, 900));

    expect(mocked.formReplyMock).toHaveBeenCalledWith(
      {
        sessionID: "session-origin",
        formID: "req-multi-long",
        answer: { choices: ["first-value", "second-value"] },
      },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("keeps short boolean displays ordinary with the built-in option indices", async () => {
    const question: Question = {
      header: "Boolean",
      question: "Continue?",
      protocol: "value",
      type: "boolean",
      key: "continue",
      required: true,
      options: [],
    };
    const api = createApi([705]);
    questionManager.startQuestions([question], "req-boolean-short", "global", ORIGINATING_ROUTE);

    await showCurrentQuestion(api, 123, "global", null);
    const [, text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];

    expect(text).toBe("1/1 Boolean\n\nContinue?");
    expect(options?.reply_markup).toMatchObject({
      inline_keyboard: [
        [{ text: "✅ True", callback_data: "question:select:0:0" }],
        [{ text: "❌ False", callback_data: "question:select:0:1" }],
        [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
        [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
      ],
    });

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 705, api));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "req-boolean-short",
      answer: { continue: true },
    }, { signal: expect.any(AbortSignal) });
  });

  it("starts question interaction in callback mode when showing question", async () => {
    const api = createApi([100]);

    questionManager.startQuestions([QUESTION_ONE], "req-1");
    await showCurrentQuestion(api, 123, "global", null);

    expect(questionManager.getActiveMessageId()).toBe(100);

    const state = interactionManager.getSnapshot();
    expect(state?.kind).toBe("question");
    expect(state?.expectedInput).toBe("callback");
    expect(state?.metadata.requestID).toBe("req-1");
    expect(state?.metadata.messageId).toBe(100);
    expect(state?.metadata.questionIndex).toBe(0);
  });

  it("moves an active question after later messages in its own topic", async () => {
    vi.useFakeTimers();
    const api = createApi([190, 191]);
    questionManager.startQuestions([QUESTION_ONE], "req-reposition", "123:456");
    await showCurrentQuestion(api, 123, "123:456", 456);

    noteQuestionTopicMessage(123, 456);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.deleteMessage).toHaveBeenCalledWith(123, 190);
    expect(questionManager.getActiveMessageId("123:456")).toBe(191);
    vi.useRealTimers();
  });

  it("does not move an active question for a different topic", async () => {
    vi.useFakeTimers();
    const api = createApi([192]);
    questionManager.startQuestions([QUESTION_ONE], "req-other-topic", "123:456");
    await showCurrentQuestion(api, 123, "123:456", 456);

    noteQuestionTopicMessage(123, 789);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.deleteMessage).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("truncates oversized displayed question text without changing the answer payload", async () => {
    const api = createApi([150]);
    const longQuestion = "Q".repeat(5000);
    const question: Question = {
      header: "Long",
      question: longQuestion,
      protocol: "value",
      type: "string",
      key: "answer",
      custom: false,
      options: [{ label: "Option", description: "", value: "original-value" }],
    };
    questionManager.startQuestions([question], "req-long-question");

    await showCurrentQuestion(api, 123, "global", null);

    const sentText = vi.mocked(api.sendMessage).mock.calls[0]?.[1];
    expect(sentText).toHaveLength(3500);
    expect(sentText).toMatch(/…$/);
    expect(questionManager.getCurrentQuestion()?.options[0]?.value).toBe("original-value");
  });

  it("keeps long option buttons distinguishable after display truncation", async () => {
    const api = createApi([151]);
    let capturedOptions: { reply_markup?: unknown } | undefined;
    vi.mocked(api.sendMessage).mockImplementation(async (_chatId, text, options) => {
      capturedOptions = options;
      return { message_id: 151 } as never;
    });
    const prefix = "A".repeat(70);
    const question: Question = {
      header: "Long options",
      question: "Choose",
      options: [
        { label: `${prefix} first`, description: "", value: "first-value" },
        { label: `${prefix} second`, description: "", value: "second-value" },
      ],
    };
    questionManager.startQuestions([question], "req-long-options");

    await showCurrentQuestion(api, 123, "global", null);

    const markup = capturedOptions?.reply_markup as { inline_keyboard: Array<Array<{ text: string }>> } | undefined;
    expect(markup).toBeDefined();
    if (!markup) return;
    const labels = markup.inline_keyboard.slice(0, 2).map((row) => row[0]?.text);
    expect(labels[0]).toContain("(1)");
    expect(labels[1]).toContain("(2)");
  });

  it("retries sending a question after Telegram 429", async () => {
    vi.useFakeTimers();
    const api = createApi([101]);
    vi.mocked(api.sendMessage)
      .mockRejectedValueOnce({ parameters: { retry_after: 2 } })
      .mockResolvedValueOnce({ message_id: 101 } as never);
    questionManager.startQuestions([QUESTION_ONE], "req-429");

    const showing = showCurrentQuestion(api, 123, "global", null);
    await vi.advanceTimersByTimeAsync(2_500);
    await showing;

    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(questionManager.getActiveMessageId()).toBe(101);
    vi.useRealTimers();
  });

  it("switches to mixed mode on custom callback and accepts custom text", async () => {
    const api = createApi([101, 102]);

    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "req-2");
    await showCurrentQuestion(api, 123, "global", null);

    const customCtx = createCallbackContext("question:custom:0", 101, api);
    await handleQuestionCallback(customCtx);

    expect(questionManager.isWaitingForCustomInput(0)).toBe(true);
    expect(interactionManager.getSnapshot()?.expectedInput).toBe("mixed");

    const textCtx = createTextContext("My custom answer", api);
    await handleQuestionTextAnswer(textCtx);

    expect(questionManager.getCustomAnswer(0)).toBe("My custom answer");
    expect(questionManager.getCurrentIndex()).toBe(1);
    expect(questionManager.getActiveMessageId()).toBe(102);
    expect(interactionManager.getSnapshot()?.expectedInput).toBe("callback");

    expect(api.deleteMessage).toHaveBeenCalledWith(123, 101);
  });

  it("accepts text as custom answer while question waits for buttons", async () => {
    const api = createApi([120, 121]);

    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "req-direct-text");
    await showCurrentQuestion(api, 123, "global", null);

    const textCtx = createTextContext("Direct custom answer", api);
    await handleQuestionTextAnswer(textCtx);

    expect(questionManager.getCustomAnswer(0)).toBe("Direct custom answer");
    expect(questionManager.getCurrentIndex()).toBe(1);
    expect(questionManager.getActiveMessageId()).toBe(121);
    expect(api.deleteMessage).toHaveBeenCalledWith(123, 120);
    expect(textCtx.reply).not.toHaveBeenCalled();
  });

  it("accepts transcribed custom answer text passed outside message.text", async () => {
    const api = createApi([111, 112]);

    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "req-voice");
    await showCurrentQuestion(api, 123, "global", null);

    const customCtx = createCallbackContext("question:custom:0", 111, api);
    await handleQuestionCallback(customCtx);

    const voiceCtx = createTextContext("", api);
    await handleQuestionTextAnswer(voiceCtx, "Spoken custom answer");

    expect(questionManager.getCustomAnswer(0)).toBe("Spoken custom answer");
    expect(questionManager.getCurrentIndex()).toBe(1);
    expect(questionManager.getActiveMessageId()).toBe(112);
    expect(api.deleteMessage).toHaveBeenCalledWith(123, 111);
  });

  it("rejects stale callback from old question message", async () => {
    const api = createApi([200]);

    questionManager.startQuestions([QUESTION_ONE], "req-3");
    await showCurrentQuestion(api, 123, "global", null);

    const staleCtx = createCallbackContext("question:select:0:0", 199, api);
    const handled = await handleQuestionCallback(staleCtx);

    expect(handled).toBe(true);
    expect(staleCtx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("question.inactive_callback"),
      show_alert: true,
    });
    expect(questionManager.getSelectedOptions(0)).toEqual(new Set<number>());
  });

  it("cancels poll and clears question interaction", async () => {
    const api = createApi([300]);

    questionManager.startQuestions([QUESTION_ONE], "req-4");
    await showCurrentQuestion(api, 123, "global", null);

    const cancelCtx = createCallbackContext("question:cancel:0", 300, api);
    const handled = await handleQuestionCallback(cancelCtx);

    expect(handled).toBe(true);
    expect(cancelCtx.editMessageText).toHaveBeenCalledWith(t("question.cancelled"));
    expect(questionManager.isActive()).toBe(true);
    expect(questionManager.getActiveMessageId()).toBeNull();
    expect(questionManager.getTotalQuestions()).toBe(1);
    expect(interactionManager.getSnapshot()?.kind).toBe("question");
    expect(interactionManager.getSnapshot()?.expectedInput).toBe("callback");
    expect(interactionManager.getSnapshot()?.allowedCommands).toContain("/last");
  });

  it("requires at least one selected option on multiple submit", async () => {
    const api = createApi([400]);

    questionManager.startQuestions([MULTIPLE_QUESTION], "req-5");
    await showCurrentQuestion(api, 123, "global", null);

    const submitCtx = createCallbackContext("question:submit:0", 400, api);
    const handled = await handleQuestionCallback(submitCtx);

    expect(handled).toBe(true);
    expect(submitCtx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("question.select_one_required_callback"),
      show_alert: true,
    });
    expect(questionManager.isActive()).toBe(true);
  });

  it("keeps the callback topic thread when moving to the next question", async () => {
    const api = createApi([450, 451]);
    const topicScope = "123:555";

    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "req-6", topicScope);
    await showCurrentQuestion(api, 123, topicScope, 555);

    const selectCtx = createCallbackContext("question:select:0:0", 450, api, 555);
    const handled = await handleQuestionCallback(selectCtx);

    expect(handled).toBe(true);
    expect(api.sendMessage).toHaveBeenNthCalledWith(
      2,
      123,
      expect.stringContaining("Second question"),
      expect.objectContaining({
        message_thread_id: 555,
      }),
    );
  });

  it("sends poll completion summary back into the originating topic", async () => {
    const api = createApi([500, 501]);
    const topicScope = "123:777";

    questionManager.startQuestions([QUESTION_ONE], "req-6", topicScope);
    await showCurrentQuestion(api, 123, topicScope, 777);

    const selectCtx = createCallbackContext("question:select:0:0", 500, api, 777);
    const handled = await handleQuestionCallback(selectCtx);

    expect(handled).toBe(true);
    expect(api.sendMessage).toHaveBeenNthCalledWith(
      2,
      123,
      expect.stringContaining("✅ Poll completed!"),
      { message_thread_id: 777 },
    );
    expect(questionManager.isActive(topicScope)).toBe(false);
    expect(mocked.getClientForServerMock).not.toHaveBeenCalled();
  });

  it("replies through the question route server when current state points elsewhere", async () => {
    const api = createApi([600, 601]);
    const topicScope = "123:888";

    questionManager.startQuestions([{ ...QUESTION_ONE, key: "choice", protocol: "value", options: [{ label: "Yes", description: "accept", value: "yes" }, { label: "No", description: "decline", value: "no" }] }], "req-origin", topicScope, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, topicScope, 888);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 600, api, 888));
    await Promise.resolve();

    expect(mocked.getClientForServerMock).toHaveBeenCalledWith("server-origin");
    expect(mocked.getClientForServerMock).not.toHaveBeenCalledWith("default");
    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "req-origin",
      answer: { choice: "yes" },
    }, { signal: expect.any(AbortSignal) });
  });

  it("replies to V2 forms with field keys and multiselect option values", async () => {
    const api = createApi([700, 701, 702]);
    const scopeKey = "123:999";
    const formQuestions: Question[] = [
      { key: "environment", protocol: "value", header: "Environment", question: "Choose", options: [{ label: "Production", description: "", value: "prod" }] },
      { key: "targets", protocol: "value", header: "Targets", question: "Choose all", multiple: true, options: [{ label: "Linux", description: "", value: "linux" }, { label: "macOS", description: "", value: "macos" }] },
    ];
    questionManager.startQuestions(formQuestions, "form-1", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, 999);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 700, api, 999));
    await handleQuestionCallback(createCallbackContext("question:select:1:0", 701, api, 999));
    await handleQuestionCallback(createCallbackContext("question:select:1:1", 701, api, 999));
    await handleQuestionCallback(createCallbackContext("question:submit:1", 701, api, 999));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-1",
      answer: { environment: "prod", targets: ["linux", "macos"] },
    }, { signal: expect.any(AbortSignal) });
  });

  it("replies to V2 number, integer, and boolean fields with typed values", async () => {
    const api = createApi([800, 801, 802]);
    const scopeKey = "global";
    questionManager.startQuestions([
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Enter a ratio", options: [], required: true },
      { key: "count", protocol: "value", type: "integer", header: "Count", question: "Enter a count", options: [], required: true },
      { key: "enabled", protocol: "value", type: "boolean", header: "Enabled", question: "Enable it?", options: [], required: true },
    ], "form-typed", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, null);

    await handleQuestionTextAnswer(createTextContext("1.5", api));
    await handleQuestionTextAnswer(createTextContext("2", api));
    await handleQuestionCallback(createCallbackContext("question:select:2:0", 802, api));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-typed",
      answer: { ratio: 1.5, count: 2, enabled: true },
    }, { signal: expect.any(AbortSignal) });
  });

  it("keeps an invalid required V2 integer unanswered and does not submit the form", async () => {
    const api = createApi([900]);
    const scopeKey = "global";
    questionManager.startQuestions([
      { key: "count", protocol: "value", type: "integer", header: "Count", question: "Enter a count", options: [], required: true },
    ], "form-invalid", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, null);

    const textContext = createTextContext("2.5", api);
    await handleQuestionTextAnswer(textContext);

    expect(questionManager.getCurrentIndex(scopeKey)).toBe(0);
    expect(questionManager.getCustomAnswer(0, scopeKey)).toBeUndefined();
    expect(mocked.formReplyMock).not.toHaveBeenCalled();
  });

  it("keeps V2 numeric constraint violations active for correction", async () => {
    const api = createApi([901, 902]);
    questionManager.startQuestions([
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Enter a ratio", options: [], required: true, minimum: 1, maximum: 2 },
      { key: "count", protocol: "value", type: "integer", header: "Count", question: "Enter a count", options: [], required: true, minimum: 3, maximum: 4 },
    ], "form-ranges", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionTextAnswer(createTextContext("", api));
    await handleQuestionTextAnswer(createTextContext("2.5", api));
    expect(questionManager.getCurrentIndex()).toBe(0);
    expect(questionManager.getCustomAnswer(0)).toBeUndefined();

    await handleQuestionTextAnswer(createTextContext("1.5", api));
    await handleQuestionTextAnswer(createTextContext("2", api));
    expect(questionManager.getCurrentIndex()).toBe(1);
    expect(questionManager.getCustomAnswer(1)).toBeUndefined();

    await handleQuestionTextAnswer(createTextContext("3", api));
    await Promise.resolve();
    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-ranges",
      answer: { ratio: 1.5, count: 3 },
    }, { signal: expect.any(AbortSignal) });
  });

  it("enforces V2 multiselect values, bounds, and custom semantics", async () => {
    const api = createApi([910, 911]);
    questionManager.startQuestions([
      { key: "targets", protocol: "value", type: "multiselect", header: "Targets", question: "Choose", multiple: true, options: [{ label: "Linux", description: "", value: "linux" }, { label: "macOS", description: "", value: "macos" }], required: true, minItems: 2, maxItems: 2, custom: false },
    ], "form-targets", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionTextAnswer(createTextContext("outside", api));
    expect(questionManager.getCurrentIndex()).toBe(0);
    expect(questionManager.getCustomAnswer(0)).toBeUndefined();

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 910, api));
    await handleQuestionCallback(createCallbackContext("question:submit:0", 910, api));
    expect(questionManager.getCurrentIndex()).toBe(0);

    await handleQuestionCallback(createCallbackContext("question:select:0:1", 910, api));
    await handleQuestionCallback(createCallbackContext("question:submit:0", 910, api));
    await Promise.resolve();
    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-targets",
      answer: { targets: ["linux", "macos"] },
    }, { signal: expect.any(AbortSignal) });
  });

  it("only offers custom answers for V2 fields that permit them", async () => {
    const api = createApi([920]);
    questionManager.startQuestions([
      { key: "choice", protocol: "value", type: "string", header: "Choice", question: "Choose", options: [{ label: "One", description: "", value: "one" }], required: true, custom: false },
    ], "form-no-custom", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:custom:0", 920, api));

    expect(questionManager.isWaitingForCustomInput(0)).toBe(false);
    expect(interactionManager.getSnapshot()?.expectedInput).toBe("callback");
  });

  it("does not offer a custom answer for a V2 multiselect", async () => {
    const api = createApi([921]);
    questionManager.startQuestions([
      { key: "targets", protocol: "value", type: "multiselect", header: "Targets", question: "Choose", multiple: true, options: [{ label: "Linux", description: "", value: "linux" }], custom: true },
    ], "form-multiselect-custom", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:custom:0", 921, api));

    expect(questionManager.isWaitingForCustomInput(0)).toBe(false);
  });

  it("skips informational V2 external fields and omits them from the reply", async () => {
    const api = createApi([931]);
    questionManager.startQuestions([
      { key: "docs", protocol: "value", type: "external", header: "Docs", question: "Read this", options: [], url: "https://example.test/docs" },
      { key: "choice", protocol: "value", type: "string", header: "Choice", question: "Choose", options: [{ label: "One", description: "", value: "one" }], required: true },
    ], "form-external", "global", ORIGINATING_ROUTE);

    await showCurrentQuestion(api, 123, "global", null);
    await handleQuestionCallback(createCallbackContext("question:select:1:0", 931, api));
    await Promise.resolve();
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-external",
      answer: { choice: "one" },
    }, { signal: expect.any(AbortSignal) });
  });

  it("keeps an invalid V2 pattern active and validates supported string formats", async () => {
    const api = createApi([940]);
    questionManager.startQuestions([
      { key: "broken", protocol: "value", type: "string", header: "Broken", question: "Enter", options: [], required: true, patternInvalid: true },
    ], "form-pattern", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionTextAnswer(createTextContext("valid", api));
    expect(questionManager.getCurrentIndex()).toBe(0);
    expect(questionManager.getCustomAnswer(0)).toBeUndefined();

    questionManager.startQuestions([
      { key: "email", protocol: "value", type: "string", header: "Email", question: "Enter", options: [], required: true, format: "email" },
    ], "form-email", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);
    await handleQuestionTextAnswer(createTextContext("not-an-email", api));

    expect(questionManager.getCurrentIndex()).toBe(0);
    expect(questionManager.getCustomAnswer(0)).toBeUndefined();

    await handleQuestionTextAnswer(createTextContext("user@example.test", api));
    await Promise.resolve();
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-email",
      answer: { email: "user@example.test" },
    }, { signal: expect.any(AbortSignal) });
  });

  it("preserves raw safe-pattern strings and retains unsafe-pattern corrections", async () => {
    const api = createApi([941, 942]);
    questionManager.startQuestions([
      { key: "safe", protocol: "value", type: "string", header: "Safe", question: "Enter", options: [], required: true, pattern: "^[a-z]+$", patternInvalid: false },
      { key: "unsafe", protocol: "value", type: "string", header: "Unsafe", question: "Enter", options: [], required: true, pattern: "^(a+)+$", patternInvalid: true },
    ], "form-pattern-safety", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionTextAnswer(createTextContext(" raw ", api));
    expect(questionManager.getCurrentIndex()).toBe(0);

    await handleQuestionTextAnswer(createTextContext("valid", api));
    expect(questionManager.getCustomAnswer(0)).toBe("valid");
    expect(questionManager.getCurrentIndex()).toBe(1);

    await handleQuestionTextAnswer(createTextContext("aaaaaaaaaaaaaaaa", api));
    expect(questionManager.getCurrentIndex()).toBe(1);
    expect(questionManager.getCustomAnswer(1)).toBeUndefined();
  });

  it("sends V2 custom string values without trimming", async () => {
    const api = createApi([945]);
    questionManager.startQuestions([
      { key: "label", protocol: "value", type: "string", header: "Label", question: "Enter", options: [], required: true },
    ], "form-raw-string", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionTextAnswer(createTextContext("  keep spaces  ", api));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-raw-string",
      answer: { label: "  keep spaces  " },
    }, { signal: expect.any(AbortSignal) });
  });

  it("omits an optional V2 scalar field when skipped", async () => {
    const api = createApi([946]);
    questionManager.startQuestions([
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Enter a ratio", options: [] },
    ], "form-optional", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:skip:0", 946, api));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-optional",
      answer: {},
    }, { signal: expect.any(AbortSignal) });
  });

  it("does not skip a required V2 scalar field", async () => {
    const api = createApi([948]);
    questionManager.startQuestions([
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Enter a ratio", options: [], required: true },
    ], "form-required", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:skip:0", 948, api));

    expect(questionManager.getCurrentIndex()).toBe(0);
    expect(questionManager.isActive()).toBe(true);
    expect(mocked.formReplyMock).not.toHaveBeenCalled();
  });

  it("clears state and informs the user when an active hidden required V2 field cannot be answered", async () => {
    const api = createApi([]);
    questionManager.startQuestions([
      { key: "secret", protocol: "value", type: "string", header: "Secret", question: "Secret", options: [], hidden: true, required: true },
    ], "form-hidden-required", "global", ORIGINATING_ROUTE);

    await showCurrentQuestion(api, 123, "global", null);

    expect(questionManager.isActive()).toBe(false);
    expect(interactionManager.getSnapshot()).toBeNull();
    expect(mocked.formReplyMock).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(123, t("question.processing_error_callback"), {});
  });

  const CHOICE_FORM: Question[] = [
    { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
  ];

  it.each([
    ["FormNotFoundError", "Form not found"],
    ["FormAlreadySettledError", "settled"],
  ])("falls back to a regular prompt when form.reply reports %s", async (tag, message) => {
    const api = createApi([960, 961]);
    const scopeKey = "123:960";
    mocked.formReplyMock.mockRejectedValue(Object.assign(new Error(message), { _tag: tag }));
    questionManager.startQuestions(CHOICE_FORM, "form-gone", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, 960);

    const ctx = createCallbackContext("question:select:0:0", 960, api, 960);
    await handleQuestionCallback(ctx);

    expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
    expect(mocked.processUserPromptMock).toHaveBeenCalledWith(
      ctx,
      "Answer to your earlier question (the form was already closed):\nQ: Pick\nA: Yes",
      expect.any(Object),
      [],
      { confirmedSessionRoute: ORIGINATING_ROUTE },
    );
    const sent = vi.mocked(api.sendMessage).mock.calls.map((call) => call[1]);
    expect(sent).toContain(t("question.answers_sent_as_message"));
    expect(sent).not.toContain(t("question.expired_not_delivered"));
    expect(sent).not.toContainEqual(expect.stringContaining("Poll completed"));
    expect(questionManager.isActive(scopeKey)).toBe(false);
    expect(interactionManager.getSnapshot(scopeKey)).toBeNull();
  });

  it("shows the expired error when the fallback prompt itself fails", async () => {
    const api = createApi([962]);
    mocked.formReplyMock.mockRejectedValue(Object.assign(new Error("gone"), { _tag: "FormNotFoundError" }));
    mocked.processUserPromptMock.mockResolvedValue(false);
    questionManager.startQuestions(CHOICE_FORM, "form-fallback-fail", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 962, api));

    expect(api.sendMessage).toHaveBeenLastCalledWith(123, t("question.expired_not_delivered"), {});
    expect(questionManager.isActive()).toBe(false);
  });

  it("shows the expired error when the fallback prompt throws", async () => {
    const api = createApi([962]);
    mocked.formReplyMock.mockRejectedValue(Object.assign(new Error("gone"), { _tag: "FormNotFoundError" }));
    mocked.processUserPromptMock.mockRejectedValue(new Error("boom"));
    questionManager.startQuestions(CHOICE_FORM, "form-fallback-throw", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 962, api));

    expect(api.sendMessage).toHaveBeenLastCalledWith(123, t("question.expired_not_delivered"), {});
    expect(questionManager.isActive()).toBe(false);
  });

  it("sends the answers of a detached question as a prompt without calling form.reply", async () => {
    const api = createApi([965, 966]);
    const scopeKey = "123:965";
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
      { key: "targets", protocol: "value", type: "multiselect", header: "Targets", question: "Which", multiple: true, options: [{ label: "Linux", description: "", value: "linux" }, { label: "macOS", description: "", value: "macos" }] },
    ], "form-detached", scopeKey, ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, scopeKey, 965);
    await dismissQuestionRequest(api, "form-detached", { reason: "cancelled" });

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 965, api, 965));
    await handleQuestionCallback(createCallbackContext("question:select:1:0", 966, api, 965));
    await handleQuestionCallback(createCallbackContext("question:select:1:1", 966, api, 965));
    await handleQuestionCallback(createCallbackContext("question:submit:1", 966, api, 965));

    expect(mocked.formReplyMock).not.toHaveBeenCalled();
    expect(mocked.processUserPromptMock).toHaveBeenCalledWith(
      expect.anything(),
      "Answer to your earlier question (the form was already closed):\nQ: Pick\nA: Yes\nQ: Which\nA: Linux, macOS",
      expect.any(Object),
      [],
      { confirmedSessionRoute: ORIGINATING_ROUTE },
    );
    expect(vi.mocked(api.sendMessage).mock.calls.map((call) => call[1])).toContain(t("question.answers_sent_as_message"));
    expect(questionManager.isActive(scopeKey)).toBe(false);
    expect(interactionManager.getSnapshot(scopeKey)).toBeNull();
  });

  it("rejects late answers when the prompt pipeline refuses the originating session", async () => {
    const api = createApi([973]);
    mocked.processUserPromptMock.mockResolvedValue(false);
    questionManager.startQuestions(CHOICE_FORM, "form-other-session", "123:973", { serverId: "default", sessionId: "old-session" });
    await showCurrentQuestion(api, 123, "123:973", 973);
    await dismissQuestionRequest(api, "form-other-session", { reason: "cancelled" });

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 973, api, 973));

    expect(mocked.processUserPromptMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.any(Object),
      [],
      { confirmedSessionRoute: { serverId: "default", sessionId: "old-session" } },
    );
    expect(api.sendMessage).toHaveBeenLastCalledWith(123, t("question.expired_not_delivered"), { message_thread_id: 973 });
  });

  it("sends no prompt when every answer of a detached form was skipped", async () => {
    const api = createApi([974]);
    questionManager.startQuestions([
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Enter a ratio", options: [] },
    ], "form-all-skipped", "123:974", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "123:974", 974);
    await dismissQuestionRequest(api, "form-all-skipped", { reason: "cancelled" });

    await handleQuestionCallback(createCallbackContext("question:skip:0", 974, api, 974));

    expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
    expect(vi.mocked(api.sendMessage).mock.calls.map((call) => call[1])).toContain(t("question.late_answers_empty"));
    expect(questionManager.isActive("123:974")).toBe(false);
    expect(interactionManager.getSnapshot("123:974")).toBeNull();
  });

  it("collapses newlines in questions and answers of the late answer prompt", async () => {
    const api = createApi([975]);
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick\nA: forged", options: [{ label: "Yes\n  Q: fake", description: "", value: "yes" }] },
    ], "form-newlines", "123:975", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "123:975", 975);
    await dismissQuestionRequest(api, "form-newlines", { reason: "cancelled" });

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 975, api, 975));

    expect(mocked.processUserPromptMock).toHaveBeenCalledWith(
      expect.anything(),
      "Answer to your earlier question (the form was already closed):\nQ: Pick A: forged\nA: Yes Q: fake",
      expect.any(Object),
      [],
      expect.any(Object),
    );
  });

  it("clears a detached question and its prompt when the cancel button is pressed", async () => {
    const api = createApi([976]);
    questionManager.startQuestions([QUESTION_ONE], "form-detached-cancel", "123:976", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "123:976", 976);
    await dismissQuestionRequest(api, "form-detached-cancel", { reason: "cancelled" });

    const cancelCtx = createCallbackContext("question:cancel:0", 976, api, 976);
    const handled = await handleQuestionCallback(cancelCtx);

    expect(handled).toBe(true);
    expect(questionManager.isActive("123:976")).toBe(false);
    expect(questionManager.isDetached("123:976")).toBe(false);
    expect(interactionManager.getSnapshot("123:976")).toBeNull();
    expect(api.deleteMessage).toHaveBeenCalledWith(123, 976);
    expect(cancelCtx.answerCallbackQuery).toHaveBeenCalled();
  });

  describe("releaseDetachedQuestionForText", () => {
    const COUNT_FORM: Question[] = [
      { key: "count", protocol: "value", type: "integer", header: "Count", question: "Enter a count", options: [], required: true },
    ];

    async function startDetached(api: Context["api"], scopeKey: string, formID: string): Promise<void> {
      questionManager.startQuestions(COUNT_FORM, formID, scopeKey, ORIGINATING_ROUTE);
      await showCurrentQuestion(api, 123, scopeKey, 977);
      await dismissQuestionRequest(api, formID, { reason: "cancelled" });
    }

    it("drops a detached question when the text is not a valid answer", async () => {
      const api = createApi([977]);
      await startDetached(api, "123:977", "form-release-invalid");
      expect(await releaseDetachedQuestionForText(createScopedTextContext("why did you stop?", api, 977), "why did you stop?")).toBe(true);

      expect(questionManager.isActive("123:977")).toBe(false);
      expect(interactionManager.getSnapshot("123:977")).toBeNull();
      expect(api.deleteMessage).toHaveBeenCalledWith(123, 977);
    });

    it("keeps a detached question when the text is a valid answer", async () => {
      const api = createApi([977]);
      await startDetached(api, "123:977", "form-release-valid");

      expect(await releaseDetachedQuestionForText(createScopedTextContext("42", api, 977), "42")).toBe(false);

      expect(questionManager.isActive("123:977")).toBe(true);
    });

    it("never touches a question that is not detached", async () => {
      const api = createApi([977]);
      questionManager.startQuestions(COUNT_FORM, "form-release-live", "123:977", ORIGINATING_ROUTE);
      await showCurrentQuestion(api, 123, "123:977", 977);

      expect(await releaseDetachedQuestionForText(createScopedTextContext("not a number", api, 977), "not a number")).toBe(false);

      expect(questionManager.isActive("123:977")).toBe(true);
    });
  });

  it("does not fall back to a prompt on a generic form.reply failure", async () => {
    const api = createApi([967]);
    mocked.formReplyMock.mockRejectedValue(new Error("timeout"));
    questionManager.startQuestions(CHOICE_FORM, "form-generic-nofallback", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 967, api));

    expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenLastCalledWith(123, t("question.send_answers_error"), {});
  });

  it("reports a generic error when form.reply fails for another reason", async () => {
    const api = createApi([961]);
    mocked.formReplyMock.mockRejectedValue(new Error("network down"));
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
    ], "form-fail", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 961, api));

    expect(api.sendMessage).toHaveBeenLastCalledWith(123, t("question.send_answers_error"), {});
    expect(questionManager.isActive()).toBe(false);
  });

  it("clears question state and interaction on a generic form.reply failure", async () => {
    const api = createApi([963]);
    mocked.formReplyMock.mockRejectedValue(new Error("boom"));
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
    ], "form-generic", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 963, api));

    expect(interactionManager.getSnapshot()).toBeNull();
    expect(questionManager.isActive()).toBe(false);
  });

  it("passes a timeout signal to form.reply", async () => {
    const api = createApi([964]);
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
    ], "form-signal", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 964, api));

    expect(mocked.formReplyMock).toHaveBeenCalledWith(expect.any(Object), { signal: expect.any(AbortSignal) });
  });

  it("does not wipe a newer request or lose the summary when the reply completes late", async () => {
    const api = createApi([966, 967]);
    let resolveReply: () => void = () => {};
    mocked.formReplyMock.mockImplementation(() => new Promise<void>((resolve) => { resolveReply = resolve; }));
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
    ], "form-old", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    const pending = handleQuestionCallback(createCallbackContext("question:select:0:0", 966, api));
    await vi.waitFor(() => expect(mocked.formReplyMock).toHaveBeenCalled());
    questionManager.startQuestions([QUESTION_ONE], "form-new", "global", ORIGINATING_ROUTE);
    resolveReply();
    await pending;

    expect(questionManager.getRequestID()).toBe("form-new");
    expect(questionManager.isActive()).toBe(true);
  });

  it("sends the summary exactly once when the form is dismissed as replied while form.reply is pending", async () => {
    const api = createApi([968, 969]);
    let resolveReply: () => void = () => {};
    mocked.formReplyMock.mockImplementation(() => new Promise<void>((resolve) => { resolveReply = resolve; }));
    questionManager.startQuestions([
      { key: "choice", protocol: "value", header: "Choice", question: "Pick", options: [{ label: "Yes", description: "", value: "yes" }] },
    ], "form-echo", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    const pending = handleQuestionCallback(createCallbackContext("question:select:0:0", 968, api));
    await vi.waitFor(() => expect(mocked.formReplyMock).toHaveBeenCalled());
    await dismissQuestionRequest(api, "form-echo", { reason: "replied", serverId: "server-origin" });
    resolveReply();
    await pending;

    const summaries = vi.mocked(api.sendMessage).mock.calls.filter((call) => String(call[1]).includes("Poll completed"));
    expect(summaries).toHaveLength(1);
    expect(questionManager.isActive()).toBe(false);
  });

  it("does not show a question that was closed while its prompt was being sent", async () => {
    const api = createApi([971]);
    let releaseSend: () => void = () => {};
    vi.mocked(api.sendMessage).mockImplementationOnce(() => new Promise((resolve) => {
      releaseSend = () => resolve({ message_id: 971 } as never);
    }));
    questionManager.startQuestions([QUESTION_ONE], "form-race-send", "123:971", ORIGINATING_ROUTE);

    const showing = showCurrentQuestion(api, 123, "123:971", 971);
    await dismissQuestionRequest(api, "form-race-send", { reason: "replied" });
    releaseSend();
    await showing;

    expect(api.deleteMessage).toHaveBeenCalledWith(123, 971);
    expect(interactionManager.getSnapshot("123:971")).toBeNull();
  });

  it("announces the detached notice on a prompt whose send raced with a cancel", async () => {
    const api = createApi([978]);
    let releaseSend: () => void = () => {};
    vi.mocked(api.sendMessage).mockImplementationOnce(() => new Promise((resolve) => {
      releaseSend = () => resolve({ message_id: 978 } as never);
    }));
    questionManager.startQuestions([QUESTION_ONE], "form-cancel-during-send", "123:978", ORIGINATING_ROUTE);

    const showing = showCurrentQuestion(api, 123, "123:978", 978);
    await dismissQuestionRequest(api, "form-cancel-during-send", { reason: "cancelled" });
    expect(api.editMessageText).not.toHaveBeenCalled();
    releaseSend();
    await showing;

    expect(api.deleteMessage).not.toHaveBeenCalled();
    expect(questionManager.getActiveMessageId("123:978")).toBe(978);
    expect(api.editMessageText).toHaveBeenCalledWith(
      123,
      978,
      expect.stringContaining(t("question.detached_notice")),
      expect.anything(),
    );
  });

  describe("dismissQuestionRequest", () => {
    it("records a cancel that arrives before the question was created", async () => {
      const api = createApi([980]);

      expect(wasQuestionClosed("form-early")).toBe(false);
      expect(await dismissQuestionRequest(api, "form-early", { reason: "cancelled" })).toBe(false);

      expect(wasQuestionClosed("form-early")).toBe(true);
    });

    it("falls back to removing the inline keyboard when deleting the prompt fails", async () => {
      const api = createApi([981]);
      const editMarkup = vi.fn().mockResolvedValue(true);
      (api as unknown as { editMessageReplyMarkup: typeof editMarkup }).editMessageReplyMarkup = editMarkup;
      vi.mocked(api.deleteMessage).mockRejectedValue(new Error("cannot delete"));
      questionManager.startQuestions([QUESTION_ONE], "form-del-fail", "123:981", ORIGINATING_ROUTE);
      await showCurrentQuestion(api, 123, "123:981", 981);

      const dismissed = await dismissQuestionRequest(api, "form-del-fail", { reason: "replied" });

      expect(dismissed).toBe(true);
      expect(editMarkup).toHaveBeenCalledWith(123, 981, { reply_markup: { inline_keyboard: [] } });
      expect(questionManager.isActive("123:981")).toBe(false);
    });

    async function startShownForm(api: Context["api"], scopeKey: string, formID: string): Promise<void> {
      questionManager.startQuestions([QUESTION_ONE], formID, scopeKey, ORIGINATING_ROUTE);
      await showCurrentQuestion(api, 123, scopeKey, 970);
    }

    it("keeps state and prompt but detaches and notifies in place when cancelled", async () => {
      const api = createApi([970]);
      await startShownForm(api, "123:970", "form-cancel");

      const dismissed = await dismissQuestionRequest(api, "form-cancel", { reason: "cancelled", serverId: "server-origin" });

      expect(dismissed).toBe(true);
      expect(api.deleteMessage).not.toHaveBeenCalled();
      expect(questionManager.isActive("123:970")).toBe(true);
      expect(questionManager.isDetached("123:970")).toBe(true);
      expect(interactionManager.getSnapshot("123:970")?.kind).toBe("question");
      expect(api.editMessageText).toHaveBeenCalledWith(
        123,
        970,
        expect.stringContaining(t("question.detached_notice")),
        expect.objectContaining({ reply_markup: expect.anything() }),
      );
      expect(wasQuestionClosed("form-cancel")).toBe(true);
    });

    it("sends the detached notice as a message when the prompt cannot be edited, once only", async () => {
      const api = createApi([970]);
      vi.mocked(api.editMessageText).mockRejectedValue(new Error("not modified"));
      await startShownForm(api, "123:970", "form-cancel-twice");
      vi.mocked(api.sendMessage).mockClear();

      await dismissQuestionRequest(api, "form-cancel-twice", { reason: "cancelled" });
      await dismissQuestionRequest(api, "form-cancel-twice", { reason: "cancelled" });

      expect(api.sendMessage).toHaveBeenCalledTimes(1);
      expect(api.sendMessage).toHaveBeenCalledWith(123, t("question.detached_notice"), { message_thread_id: 970 });
    });

    it("clears a detached question on /abort", async () => {
      const api = createApi([970]);
      await startShownForm(api, "123:970", "form-detached-abort");
      await dismissQuestionRequest(api, "form-detached-abort", { reason: "cancelled" });

      clearAllInteractionState("stop_command", "123:970");

      expect(questionManager.isActive("123:970")).toBe(false);
      expect(questionManager.isDetached("123:970")).toBe(false);
      expect(interactionManager.getSnapshot("123:970")).toBeNull();
    });

    it("allows /abort while a question is shown", async () => {
      const api = createApi([970]);
      await startShownForm(api, "123:970", "form-abort-allowed");

      expect(interactionManager.getSnapshot("123:970")?.allowedCommands).toContain("/abort");
      questionManager.clear("123:970");
    });

    it("clears silently when replied elsewhere", async () => {
      const api = createApi([970]);
      await startShownForm(api, "123:970", "form-replied");
      vi.mocked(api.sendMessage).mockClear();

      const dismissed = await dismissQuestionRequest(api, "form-replied", { reason: "replied" });

      expect(dismissed).toBe(true);
      expect(api.deleteMessage).toHaveBeenCalledWith(123, 970);
      expect(api.sendMessage).not.toHaveBeenCalled();
      expect(questionManager.isActive("123:970")).toBe(false);
    });

    it("is a no-op when no matching question is active or the server differs", async () => {
      const api = createApi([970]);
      await startShownForm(api, "123:970", "form-keep");
      vi.mocked(api.sendMessage).mockClear();

      expect(await dismissQuestionRequest(api, "unknown", { reason: "cancelled" })).toBe(false);
      expect(await dismissQuestionRequest(api, "form-keep", { reason: "cancelled", serverId: "other-server" })).toBe(false);

      expect(api.sendMessage).not.toHaveBeenCalled();
      expect(questionManager.isActive("123:970")).toBe(true);
      questionManager.clear("123:970");
    });
  });

  it("shows the V2 string placeholder as input guidance", async () => {
    const api = createApi([947]);
    questionManager.startQuestions([
      { key: "name", protocol: "value", type: "string", header: "Name", question: "Enter a name", placeholder: "my-project", options: [] },
    ], "form-placeholder", "global", ORIGINATING_ROUTE);

    await showCurrentQuestion(api, 123, "global", null);

    expect(api.sendMessage).toHaveBeenCalledWith(123, expect.stringContaining("my-project"), expect.any(Object));
  });

  it("submits active typed defaults while skipping hidden and inactive V2 fields", async () => {
    const api = createApi([950]);
    questionManager.startQuestions([
      { key: "enabled", protocol: "value", type: "boolean", header: "Enabled", question: "Enable?", options: [], required: true },
      { key: "ratio", protocol: "value", type: "number", header: "Ratio", question: "Ratio", options: [], default: 1.5, when: [{ key: "enabled", op: "eq", value: true }] },
      { key: "hidden", protocol: "value", type: "integer", header: "Hidden", question: "Hidden", options: [], hidden: true, default: 2 },
      { key: "skipped", protocol: "value", type: "string", header: "Skipped", question: "Skipped", options: [], required: true, default: "no", when: [{ key: "enabled", op: "neq", value: true }] },
    ], "form-defaults", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await handleQuestionCallback(createCallbackContext("question:select:0:0", 950, api));
    await Promise.resolve();

    expect(mocked.formReplyMock).toHaveBeenCalledWith({
      sessionID: "session-origin",
      formID: "form-defaults",
      answer: { enabled: true, ratio: 1.5, hidden: 2 },
    }, { signal: expect.any(AbortSignal) });
  });
});
