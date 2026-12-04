import { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ADMIN_ID = 123456789;
const MEMBER_ID = 987654321;
const REMOTE_CHAT_ID = -100555;
const REMOTE_THREAD_ID = 42;
const ORIGIN_CHAT_ID = -100111;
const ORIGIN_THREAD_ID = 1;

const mocked = vi.hoisted(() => ({
  getTopicSessionBinding: vi.fn(),
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  SCOPE_CONTEXT,
  getScopeFromContext,
  resolveAdminRemoteOriginContext,
} from "../../src/bot/scope.js";

function createTopicContext(fromId: number, threadId: number): Context {
  const update = {
    update_id: 1,
    message: {
      message_id: 9,
      date: 0,
      text: "/whisper",
      from: { id: fromId, is_bot: false, first_name: "User" },
      chat: { id: REMOTE_CHAT_ID, type: "supergroup", title: "Remote", is_forum: true },
      message_thread_id: threadId,
      is_topic_message: true,
    },
  };
  return new Context(update as never, {} as never, undefined as never);
}

describe("resolveAdminRemoteOriginContext", () => {
  beforeEach(() => {
    mocked.getTopicSessionBinding.mockReset();
    mocked.getTopicSessionBinding.mockReturnValue({
      isRemote: true,
      originChatId: ORIGIN_CHAT_ID,
      originThreadId: ORIGIN_THREAD_ID,
    });
  });

  it("rebases the admin's remote-topic context onto the origin General", () => {
    const ctx = createTopicContext(ADMIN_ID, REMOTE_THREAD_ID);

    const origin = resolveAdminRemoteOriginContext(ctx, mocked.getTopicSessionBinding);

    expect(origin).not.toBeNull();
    expect(origin?.chat?.id).toBe(ORIGIN_CHAT_ID);
    expect(origin?.msg?.is_topic_message).toBe(false);
    expect(getScopeFromContext(origin!)?.context).toBe(SCOPE_CONTEXT.GROUP_GENERAL);
    expect(mocked.getTopicSessionBinding).toHaveBeenCalledWith(
      `${REMOTE_CHAT_ID}:${REMOTE_THREAD_ID}`,
    );
  });

  it("returns null for a member in the same remote topic", async () => {
    const ctx = createTopicContext(MEMBER_ID, REMOTE_THREAD_ID);

    expect(resolveAdminRemoteOriginContext(ctx, mocked.getTopicSessionBinding)).toBeNull();
  });

  it("returns null for the admin in a topic that is not remote", async () => {
    mocked.getTopicSessionBinding.mockReturnValue({ isRemote: false });
    const ctx = createTopicContext(ADMIN_ID, REMOTE_THREAD_ID);

    expect(resolveAdminRemoteOriginContext(ctx, mocked.getTopicSessionBinding)).toBeNull();
  });

  it("returns null for the admin in General", async () => {
    const ctx = createTopicContext(ADMIN_ID, ORIGIN_THREAD_ID);

    expect(resolveAdminRemoteOriginContext(ctx, mocked.getTopicSessionBinding)).toBeNull();
    expect(mocked.getTopicSessionBinding).not.toHaveBeenCalled();
  });
});
