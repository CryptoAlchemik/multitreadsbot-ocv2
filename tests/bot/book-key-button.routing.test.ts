import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GrammyError } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";
import { keyCallbackData } from "../../src/book/key-menu.js";
import { getBook, resetBookProgressState, saveBook } from "../../src/book/progress.js";
import { resetKeyGateStateForTests } from "../../src/book/key-gate.js";
import type { BookState } from "../../src/book/types.js";
import { t } from "../../src/i18n/index.js";
import { keyIdFor } from "../helpers/key-id.js";

vi.mock("../../src/bot/middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (_ctx, next) => await next()),
}));

vi.mock("../../src/book/flow.js", () => ({
  runBookFlow: vi.fn(),
  abortBookFlow: vi.fn(),
  isBookFlowRunning: vi.fn().mockReturnValue(false),
}));

const OWNER_ID = 42;
const CHAT_ID = -100222;
const THREAD_ID = 200;
const BOOK_ID = "routebook";
const SETUP_MENU_MESSAGE_ID = 10;
const FAILURE_MESSAGE_ID = 55;
const PRIMARY = "AIza-fake-route-primary-11111111";
const POOL_KEY = "AIza-fake-route-pool-22222222";
const NOT_MODIFIED = "Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message";

type ApiCall = { method: string; payload: Record<string, unknown> };

describe("book key button through the bot callback router", () => {
  let dir: string;
  let savedPrimary: string;
  let savedKeysDir: string;
  let calls: ApiCall[];
  let editResult: "ok" | "not-modified";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "book-key-route-"));
    savedPrimary = config.tts.geminiApiKey;
    savedKeysDir = config.tts.geminiKeysDir;
    process.env.OPENCODE_TELEGRAM_HOME = dir;
    config.tts.geminiApiKey = PRIMARY;
    config.tts.geminiKeysDir = await writePoolDir();
    resetKeyGateStateForTests();
    resetBookProgressState();
    calls = [];
    editResult = "ok";
    saveBook(makeBook());
  });

  afterEach(async () => {
    config.tts.geminiApiKey = savedPrimary;
    config.tts.geminiKeysDir = savedKeysDir;
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(dir, { recursive: true, force: true });
  });

  it("renders the chooser on the failure message the user pressed, not on the setup menu", async () => {
    // Given
    const bot = await createTestBot();

    // When
    await bot.handleUpdate(callbackUpdate(`book:${BOOK_ID}:keys`, FAILURE_MESSAGE_ID));

    // Then
    expect(answerCalls()).toHaveLength(1);
    const edit = editCalls();
    expect(edit).toHaveLength(1);
    expect(edit[0].payload.message_id).toBe(FAILURE_MESSAGE_ID);
  });

  it("selects the pressed pool key, persists it, and edits the message the user pressed", async () => {
    // Given
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    const bot = await createTestBot();

    // When
    await bot.handleUpdate(callbackUpdate(keyCallbackData(BOOK_ID, poolId), FAILURE_MESSAGE_ID));

    // Then
    expect(getBook(BOOK_ID)?.geminiKeyId).toBe(poolId);
    expect(editCalls()[0]?.payload.message_id).toBe(FAILURE_MESSAGE_ID);
  });

  it("answers the key selection with a visible confirmation even when Telegram reports not modified", async () => {
    // Given
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    editResult = "not-modified";
    const bot = await createTestBot();

    // When
    await bot.handleUpdate(callbackUpdate(keyCallbackData(BOOK_ID, poolId), FAILURE_MESSAGE_ID));

    // Then
    expect(getBook(BOOK_ID)?.geminiKeyId).toBe(poolId);
    expect(answerCalls().at(-1)?.payload).toMatchObject({ text: t("book.key.selected") });
  });

  async function createTestBot() {
    const { createBot } = await import("../../src/bot/index.js");
    const bot = createBot();
    bot.botInfo = {
      id: 999,
      is_bot: true,
      first_name: "Test Bot",
      username: "test_bot",
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      if (method.startsWith("editMessage") && editResult === "not-modified") {
        throw new GrammyError(`Call to '${method}' failed! (400: ${NOT_MODIFIED})`, { ok: false, error_code: 400, description: NOT_MODIFIED }, method, payload as Record<string, unknown>);
      }
      return { ok: true, result: true } as never;
    });
    return bot;
  }

  function answerCalls(): ApiCall[] {
    return calls.filter((call) => call.method === "answerCallbackQuery");
  }

  function editCalls(): ApiCall[] {
    return calls.filter((call) => call.method.startsWith("editMessage"));
  }

  function makeBook(): BookState {
    return {
      id: BOOK_ID,
      chatId: CHAT_ID,
      threadId: THREAD_ID,
      userId: OWNER_ID,
      title: "Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      menuMessageId: SETUP_MENU_MESSAGE_ID,
      updatedAt: Date.now(),
    };
  }

  function callbackUpdate(data: string, messageId: number): Update {
    return {
      update_id: 1,
      callback_query: {
        id: "cbq-route",
        chat_instance: "chat-instance",
        from: { id: OWNER_ID, is_bot: false, first_name: "Owner" },
        data,
        message: {
          message_id: messageId,
          date: 1,
          chat: { id: CHAT_ID, type: "supergroup", title: "Forum", is_forum: true },
          message_thread_id: THREAD_ID,
          is_topic_message: true,
          text: "failure",
        },
      },
    } as Update;
  }

  async function writePoolDir(): Promise<string> {
    const keysDir = path.join(dir, "pool");
    await mkdir(keysDir, { recursive: true, mode: 0o700 });
    const file = path.join(keysDir, "key.json");
    await writeFile(file, JSON.stringify({ gemini_api_key: POOL_KEY }));
    await chmod(file, 0o600);
    return keysDir;
  }
});
