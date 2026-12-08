import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { questionManager } from "../../../src/question/manager.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import {
  dismissQuestionRequest,
  handleQuestionCallback,
  resumePersistedQuestionForm,
  showCurrentQuestion,
} from "../../../src/bot/handlers/question.js";
import { initQuestionFormStore, resetQuestionFormStore } from "../../../src/question/form-store.js";
import type { Question } from "../../../src/question/types.js";
import type { SessionRoute } from "../../../src/session/route.js";
import { logger } from "../../../src/utils/logger.js";

const mocked = vi.hoisted(() => ({
  formReplyMock: vi.fn(),
  getClientForServerMock: vi.fn(),
}));

vi.mock("../../../src/bot/handlers/prompt.js", () => ({
  processUserPrompt: vi.fn(),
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

function createCallbackContext(data: string, messageId: number, api: Context["api"]): Context {
  return {
    chat: { id: 123 },
    callbackQuery: {
      data,
      message: { message_id: messageId },
    } as Context["callbackQuery"],
    api,
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function telegramBadRequest(description: string): Error {
  return Object.assign(new Error(`400: ${description}`), { error_code: 400, description });
}

describe("bot/handlers/question restart recovery", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    questionManager.clear();
    interactionManager.clear("test_setup");
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "question-form-store-"));
    file = path.join(dir, "question-forms.json");
    initQuestionFormStore(file);
    mocked.formReplyMock.mockReset().mockResolvedValue(undefined);
    mocked.getClientForServerMock.mockReset().mockResolvedValue({
      client: { session: { form: { reply: mocked.formReplyMock } } },
    });
  });

  afterEach(() => {
    resetQuestionFormStore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("re-attaches a form that is on screen before restart without posting it again", async () => {
    const api = createApi([100, 101]);
    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "form-restart", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);
    await handleQuestionCallback(createCallbackContext("question:select:0:1", 100, api));
    expect(api.sendMessage).toHaveBeenCalledTimes(2);

    questionManager.clear("global");
    interactionManager.clear("test_restart");
    initQuestionFormStore(file);
    const restartedApi = createApi([]);

    await expect(
      resumePersistedQuestionForm(restartedApi, 123, "global", null, "form-restart"),
    ).resolves.toBe(true);

    expect(restartedApi.sendMessage).not.toHaveBeenCalled();
    expect(restartedApi.editMessageText).toHaveBeenCalledWith(
      123,
      101,
      expect.stringContaining("Second question"),
      expect.anything(),
    );
    expect(questionManager.getCurrentIndex("global")).toBe(1);
    expect(questionManager.getActiveMessageId("global")).toBe(101);
    expect(Array.from(questionManager.getSelectedOptions(0, "global"))).toEqual([1]);
    expect(questionManager.getSessionRoute("global")).toEqual(ORIGINATING_ROUTE);

    await handleQuestionCallback(createCallbackContext("question:select:1:0", 101, restartedApi));
    expect(mocked.formReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({ sessionID: "session-origin", formID: "form-restart" }),
      expect.anything(),
    );
  });

  it("posts the current question again with restored answers when its message is gone", async () => {
    const api = createApi([100, 101]);
    questionManager.startQuestions([QUESTION_ONE, QUESTION_TWO], "form-gone", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);
    await handleQuestionCallback(createCallbackContext("question:select:0:1", 100, api));

    questionManager.clear("global");
    initQuestionFormStore(file);
    const restartedApi = createApi([102]);
    vi.mocked(restartedApi.editMessageText).mockRejectedValueOnce(
      telegramBadRequest("Bad Request: message to edit not found"),
    );

    await expect(
      resumePersistedQuestionForm(restartedApi, 123, "global", null, "form-gone"),
    ).resolves.toBe(true);

    expect(restartedApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(questionManager.getCurrentIndex("global")).toBe(1);
    expect(questionManager.getActiveMessageId("global")).toBe(102);
    expect(Array.from(questionManager.getSelectedOptions(0, "global"))).toEqual([1]);
  });

  it("does not restore a stored form for another request", async () => {
    const api = createApi([100]);
    questionManager.startQuestions([QUESTION_ONE], "form-stored", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    questionManager.clear("global");
    initQuestionFormStore(file);

    await expect(
      resumePersistedQuestionForm(createApi([]), 123, "global", null, "form-other"),
    ).resolves.toBe(false);
    expect(questionManager.isActive("global")).toBe(false);
  });

  it("ignores an unreadable store file and warns", async () => {
    fs.writeFileSync(file, "{broken");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    expect(() => initQuestionFormStore(file)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    await expect(
      resumePersistedQuestionForm(createApi([]), 123, "global", null, "form-x"),
    ).resolves.toBe(false);
    warn.mockRestore();
  });

  it("removes the stored form once it is cancelled elsewhere", async () => {
    const api = createApi([100]);
    questionManager.startQuestions([QUESTION_ONE], "form-cancelled", "global", ORIGINATING_ROUTE);
    await showCurrentQuestion(api, 123, "global", null);

    await dismissQuestionRequest(api, "form-cancelled", { reason: "cancelled" });

    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({});
  });
});
