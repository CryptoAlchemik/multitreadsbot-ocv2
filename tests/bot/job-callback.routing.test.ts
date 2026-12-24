import type { Update } from "grammy/types";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";

const mocked = vi.hoisted(() => ({
  handleJobCallback: vi.fn(),
}));

vi.mock("../../src/transcribe/job-status.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/transcribe/job-status.js")>()),
  handleJobCallback: mocked.handleJobCallback,
}));

const ALLOWED_USER_ID = 4242;
const DENIED_USER_ID = 9999;
const CHAT_ID = -100222;
const THREAD_ID = 42;
const JOB_CALLBACK = "tj:s:2439d3813f4a2f7988ce14cdbc660029";

function jobCallbackUpdate(userId: number, data: string): Update {
  return {
    update_id: 1,
    callback_query: {
      id: "cbq-job",
      chat_instance: "chat-instance",
      from: { id: userId, is_bot: false, first_name: "User" },
      data,
      message: {
        message_id: 9,
        date: 1,
        chat: { id: CHAT_ID, type: "supergroup", title: "Forum", is_forum: true },
        message_thread_id: THREAD_ID,
        is_topic_message: true,
        text: "status",
      },
    },
  } as Update;
}

describe("tj: job callbacks through the bot router", () => {
  let savedAllowed: number[];

  beforeAll(async () => {
    await import("../../src/bot/index.js");
  }, 60_000);

  beforeEach(() => {
    savedAllowed = [...config.telegram.allowedUserIds];
    config.telegram.allowedUserIds.splice(0, config.telegram.allowedUserIds.length, ALLOWED_USER_ID);
    mocked.handleJobCallback.mockReset();
    mocked.handleJobCallback.mockResolvedValue(true);
  });

  afterEach(() => {
    config.telegram.allowedUserIds.splice(0, config.telegram.allowedUserIds.length, ...savedAllowed);
  });

  it("routes a tj: callback from an allowed user to the job handler", async () => {
    const { createBot } = await import("../../src/bot/index.js");
    const bot = createBot();
    bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: true, allows_users_to_create_topics: true } as never;

    await bot.handleUpdate(jobCallbackUpdate(ALLOWED_USER_ID, JOB_CALLBACK));

    expect(mocked.handleJobCallback).toHaveBeenCalledTimes(1);
  });

  it("rejects a tj: callback from a user outside the allowed list before the job handler runs", async () => {
    const { createBot } = await import("../../src/bot/index.js");
    const bot = createBot();
    bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: true, allows_users_to_create_topics: true } as never;

    await bot.handleUpdate(jobCallbackUpdate(DENIED_USER_ID, JOB_CALLBACK));

    expect(mocked.handleJobCallback).not.toHaveBeenCalled();
  });
});
