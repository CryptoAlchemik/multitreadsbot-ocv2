import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Update, UserFromGetMe } from "grammy/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { questionManager } from "../../src/question/manager.js";
import { interactionManager } from "../../src/interaction/manager.js";
import type { Question } from "../../src/question/types.js";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
  getTopicBindingByScopeKey: vi.fn(),
  getSessionRouteTarget: vi.fn(),
  handleRemoteSeInput: vi.fn(),
  processUserPrompt: vi.fn(),
  showCurrentQuestion: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return { ...actual, getCurrentProject: mocked.getCurrentProject };
});

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return {
    ...actual,
    getTopicBindingByScopeKey: mocked.getTopicBindingByScopeKey,
    getSessionRouteTarget: mocked.getSessionRouteTarget,
  };
});

vi.mock("../../src/bot/commands/remote_se.js", () => ({
  handleRemoteSeCallback: vi.fn().mockResolvedValue(false),
  handleRemoteSeInput: mocked.handleRemoteSeInput,
  remoteSeCommand: vi.fn(),
}));

vi.mock("../../src/bot/handlers/prompt.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/prompt.js")>();
  return { ...actual, processUserPrompt: mocked.processUserPrompt };
});

vi.mock("../../src/bot/handlers/question.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/question.js")>();
  return { ...actual, showCurrentQuestion: mocked.showCurrentQuestion };
});

vi.mock("../../src/bot/middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (_ctx, next) => await next()),
}));

const BOT_INFO: UserFromGetMe = {
  id: 999,
  is_bot: true,
  first_name: "Test Bot",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
};
const SCOPE_KEY = "-100222:42";
const COUNT_FORM: Question[] = [
  { key: "count", protocol: "value", type: "integer", header: "Count", question: "Enter a count", options: [], required: true },
];

function textUpdate(text: string): Update {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: 1,
      chat: { id: -100222, type: "supergroup", title: "Forum", is_forum: true },
      from: { id: 777, is_bot: false, first_name: "Owner" },
      message_thread_id: 42,
      is_topic_message: true,
      text,
    },
  };
}

async function createTestBot() {
  const { createBot } = await import("../../src/bot/index.js");
  const bot = createBot();
  bot.botInfo = BOT_INFO;
  bot.api.config.use(async () => ({ ok: true, result: true }) as never);
  return bot;
}

describe("bot question wiring", () => {
  beforeEach(() => {
    questionManager.clear(SCOPE_KEY);
    interactionManager.clear("test_setup", SCOPE_KEY);
    mocked.processUserPrompt.mockReset().mockResolvedValue(true);
    mocked.showCurrentQuestion.mockReset().mockResolvedValue(undefined);
    mocked.handleRemoteSeInput.mockReset().mockResolvedValue(false);
    mocked.getSessionRouteTarget.mockReset();
    mocked.getCurrentProject.mockReturnValue({ id: "project-id", name: "Project", worktree: "/repo/project" });
    mocked.getTopicBindingByScopeKey.mockReturnValue({ scopeKey: SCOPE_KEY });
  });

  describe("detached question text routing", () => {
    async function startDetached(): Promise<void> {
      questionManager.startQuestions(COUNT_FORM, "form-detached", SCOPE_KEY, { serverId: "default", sessionId: "s1" });
      questionManager.setActiveMessageId(500, SCOPE_KEY);
      questionManager.markDetached(SCOPE_KEY);
    }

    it("forwards text that does not answer the current field as a regular prompt and drops the question", async () => {
      await startDetached();
      const bot = await createTestBot();

      await bot.handleUpdate(textUpdate("why did you stop?"));

      expect(mocked.processUserPrompt).toHaveBeenCalledWith(
        expect.anything(),
        "why did you stop?",
        expect.any(Object),
      );
      expect(questionManager.isActive(SCOPE_KEY)).toBe(false);
    }, 15000);

    it("keeps treating a valid answer as an answer and sends it as a late-answer prompt", async () => {
      await startDetached();
      const bot = await createTestBot();

      await bot.handleUpdate(textUpdate("42"));

      expect(mocked.processUserPrompt).toHaveBeenCalledTimes(1);
      expect(mocked.processUserPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("Q: Enter a count\nA: 42"),
        expect.any(Object),
        [],
        { confirmedSessionRoute: { serverId: "default", sessionId: "s1" } },
      );
      expect(questionManager.isActive(SCOPE_KEY)).toBe(false);
    }, 15000);

    it("keeps rejecting invalid text for a question that is not detached", async () => {
      questionManager.startQuestions(COUNT_FORM, "form-live", SCOPE_KEY, { serverId: "default", sessionId: "s1" });
      const bot = await createTestBot();

      await bot.handleUpdate(textUpdate("why did you stop?"));

      expect(mocked.processUserPrompt).not.toHaveBeenCalled();
      expect(questionManager.isActive(SCOPE_KEY)).toBe(true);
    });
  });

  describe("presentQuestion", () => {
    const target = { chatId: -100222, threadId: 42, scopeKey: SCOPE_KEY };

    it("stores a default-server route when the question arrives with a bare session id", async () => {
      mocked.getSessionRouteTarget.mockReturnValue(target);
      await createTestBot();
      const { presentQuestion } = await import("../../src/bot/index.js");

      await presentQuestion("session-1", COUNT_FORM, "form-default");

      expect(questionManager.getSessionRoute(SCOPE_KEY)).toEqual({ serverId: "default", sessionId: "session-1" });
      expect(mocked.showCurrentQuestion).toHaveBeenCalledTimes(1);
    });

    it("stores an explicit route unchanged", async () => {
      mocked.getSessionRouteTarget.mockReturnValue(target);
      await createTestBot();
      const { presentQuestion } = await import("../../src/bot/index.js");

      await presentQuestion({ serverId: "remote", sessionId: "session-2" }, COUNT_FORM, "form-remote");

      expect(questionManager.getSessionRoute(SCOPE_KEY)).toEqual({ serverId: "remote", sessionId: "session-2" });
    });

    it("shows a form that is delivered twice only once", async () => {
      mocked.getSessionRouteTarget.mockReturnValue(target);
      mocked.showCurrentQuestion.mockImplementation(async () => {
        questionManager.setActiveMessageId(500, SCOPE_KEY);
      });
      await createTestBot();
      const { presentQuestion } = await import("../../src/bot/index.js");

      await presentQuestion("session-1", COUNT_FORM, "form-twice");
      await presentQuestion("session-1", COUNT_FORM, "form-twice");

      expect(mocked.showCurrentQuestion).toHaveBeenCalledTimes(1);
    });

    it("re-attaches a form stored before restart instead of posting it again", async () => {
      mocked.getSessionRouteTarget.mockReturnValue(target);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "question-index-restart-"));
      const file = path.join(dir, "question-forms.json");
      const { initQuestionFormStore, resetQuestionFormStore, saveQuestionForm } = await import(
        "../../src/question/form-store.js"
      );
      try {
        initQuestionFormStore(file);
        questionManager.startQuestions(COUNT_FORM, "form-restart", SCOPE_KEY, { serverId: "default", sessionId: "session-1" });
        questionManager.setActiveMessageId(500, SCOPE_KEY);
        saveQuestionForm(SCOPE_KEY);
        questionManager.clear(SCOPE_KEY);
        resetQuestionFormStore();
        initQuestionFormStore(file);

        const telegramCalls: Array<{ method: string; payload: unknown }> = [];
        const bot = await createTestBot();
        bot.api.config.use(async (_prev, method, payload) => {
          telegramCalls.push({ method, payload });
          return { ok: true, result: method === "sendMessage" ? { message_id: 999 } : true } as never;
        });
        const { presentQuestion } = await import("../../src/bot/index.js");

        await presentQuestion("session-1", COUNT_FORM, "form-restart");

        expect(telegramCalls.filter((call) => call.method === "sendMessage")).toHaveLength(0);
        expect(telegramCalls.filter((call) => call.method === "editMessageText")).toHaveLength(1);
        expect(questionManager.getActiveMessageId(SCOPE_KEY)).toBe(500);
      } finally {
        resetQuestionFormStore();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("skips a form that was cancelled before it was created", async () => {
      mocked.getSessionRouteTarget.mockReturnValue(target);
      await createTestBot();
      const { dismissQuestionRequest } = await import("../../src/bot/handlers/question.js");
      const { presentQuestion } = await import("../../src/bot/index.js");

      await dismissQuestionRequest({} as never, "form-early", { reason: "cancelled" });
      await presentQuestion("session-1", COUNT_FORM, "form-early");

      expect(mocked.showCurrentQuestion).not.toHaveBeenCalled();
      expect(questionManager.isActive(SCOPE_KEY)).toBe(false);
    });
  });
});
