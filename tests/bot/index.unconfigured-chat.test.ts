import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
}));

vi.mock("../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/manager.js")>();
  return { ...actual, getCurrentProject: mocked.getCurrentProject };
});

describe("bot unconfigured forum chats", () => {
  beforeEach(() => {
    mocked.getCurrentProject.mockReturnValue(undefined);
  });

  it("does not rename the General topic", async () => {
    const editGeneralForumTopic = vi.fn().mockResolvedValue(true);
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1, is_topic_message: true },
      api: { editGeneralForumTopic },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    await __testing.ensureGeneralTopicName(ctx);

    expect(editGeneralForumTopic).not.toHaveBeenCalled();
  }, 15_000);

  it("does not treat an unconfigured General topic as the control lane", async () => {
    const ctx = {
      chat: { id: -100222, type: "supergroup", is_forum: true },
      message: { text: "hello", message_thread_id: 1, is_topic_message: true },
    } as unknown as Context;
    const { __testing } = await import("../../src/bot/index.js");

    expect(__testing.isGroupGeneralControlScope(ctx)).toBe(false);
    expect(__testing.isUnconfiguredGroupScope(ctx)).toBe(true);
  });
});
