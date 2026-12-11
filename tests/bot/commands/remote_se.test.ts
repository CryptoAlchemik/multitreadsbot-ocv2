import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRemoteSelectableCommandNames } from "../../../src/bot/commands/definitions.js";
import { interactionManager } from "../../../src/interaction/manager.js";

const mocked = vi.hoisted(() => ({
  getCurrentProject: vi.fn(),
  getTopicSessionBindings: vi.fn(),
  getTopicBinding: vi.fn(),
  setTopicSessionBinding: vi.fn(),
  clearTopicSessionBinding: vi.fn(),
  getGroupAllowedUserIds: vi.fn(() => [] as number[]),
  setGroupAllowedUserIds: vi.fn(),
  setCurrentProject: vi.fn(),
  setCurrentSession: vi.fn(),
  setCurrentAgent: vi.fn(),
  setCurrentModel: vi.fn(),
  registerTopicSessionBinding: vi.fn(),
  getClientForScope: vi.fn(),
  sessionCreate: vi.fn(),
  summarySetSession: vi.fn(),
  getChat: vi.fn(),
  getMe: vi.fn(),
  getChatMember: vi.fn(),
  createForumTopic: vi.fn(),
  sendMessage: vi.fn(),
  editMessageText: vi.fn(),
  answerCallbackQuery: vi.fn(),
  ensureEventSubscription: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/settings/manager.js")>();
  return {
    ...actual,
    getCurrentProject: mocked.getCurrentProject,
    getTopicSessionBindings: mocked.getTopicSessionBindings,
    setTopicSessionBinding: mocked.setTopicSessionBinding,
    clearTopicSessionBinding: mocked.clearTopicSessionBinding,
    getGroupAllowedUserIds: mocked.getGroupAllowedUserIds,
    setGroupAllowedUserIds: mocked.setGroupAllowedUserIds,
    setCurrentProject: mocked.setCurrentProject,
    setCurrentAgent: mocked.setCurrentAgent,
    setCurrentModel: mocked.setCurrentModel,
  };
});

vi.mock("../../../src/session/manager.js", () => ({
  setCurrentSession: mocked.setCurrentSession,
}));

vi.mock("../../../src/topic/manager.js", () => ({
  getTopicBinding: mocked.getTopicBinding,
  registerTopicSessionBinding: mocked.registerTopicSessionBinding,
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScope,
}));

vi.mock("../../../src/summary/aggregator.js", () => ({
  summaryAggregator: {
    setSession: mocked.summarySetSession,
    clear: vi.fn(),
    stopTypingIndicator: vi.fn(),
  },
}));

describe("bot/commands/remote_se", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    interactionManager.clear("test_setup", "chat:111");
    mocked.getCurrentProject.mockReturnValue({
      id: "p1",
      worktree: "/repo",
      serverId: "staging",
    });
    mocked.getTopicSessionBindings.mockReturnValue({});
    mocked.getClientForScope.mockResolvedValue({
      serverId: "staging",
      client: { session: { create: mocked.sessionCreate } },
    });
    mocked.getChat.mockResolvedValue({ id: 222, type: "supergroup", is_forum: true });
    mocked.getMe.mockResolvedValue({ id: 999, is_bot: true });
    mocked.getChatMember.mockResolvedValue({
      status: "administrator",
      can_manage_topics: true,
    });
    mocked.sessionCreate.mockResolvedValue({
      id: "s1",
      title: "Remote session",
      location: { directory: "/repo" },
    });
    mocked.createForumTopic.mockResolvedValue({ message_thread_id: 2 });
    mocked.getTopicBinding.mockReturnValue({
      serverId: "staging",
      scopeKey: "222:2",
      chatId: 222,
      threadId: 2,
      sessionId: "s1",
      projectId: "p1",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
  });

  it("waits for retry when the target chat lacks required bot rights", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "text",
        metadata: { stage: "remote_se:chat_id", projectId: "p1" },
      },
      "chat:111",
    );
    mocked.getChatMember.mockResolvedValue({
      status: "administrator",
      can_manage_topics: false,
    });
    const reply = vi.fn();
    const ctx = {
      chat: { id: 111, type: "supergroup" },
      message: { text: "222" },
      reply,
      api: {
        getChat: mocked.getChat,
        getMe: mocked.getMe,
        getChatMember: mocked.getChatMember,
      },
    } as unknown as Context;
    const { handleRemoteSeInput } = await import("../../../src/bot/commands/remote_se.js");

    const handled = await handleRemoteSeInput(ctx);

    expect(handled).toBe(true);
    expect(interactionManager.getSnapshot("chat:111")?.metadata.stage).toBe(
      "remote_se:permissions",
    );
    expect(reply).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("shows readable remote session names instead of chat and topic ids", async () => {
    mocked.getTopicSessionBindings.mockReturnValue({
      "222:2": {
        serverId: "staging",
        scopeKey: "222:2",
        chatId: 222,
        threadId: 2,
        sessionId: "s1",
        projectId: "p1",
        topicName: "Feature Planning",
        status: "active",
        createdAt: 1,
        updatedAt: 1,
        isRemote: true,
      },
    });
    const reply = vi.fn();
    const ctx = {
      chat: { id: 111, type: "supergroup" },
      message: { text: "/remote_se", message_thread_id: 1, is_topic_message: true },
      reply,
    } as unknown as Context;
    const { remoteSeCommand } = await import("../../../src/bot/commands/remote_se.js");

    await remoteSeCommand(ctx as never);

    const keyboard = reply.mock.calls[0]?.[1]?.reply_markup;
    const buttonText = keyboard?.inline_keyboard?.[0]?.[0]?.text;
    expect(buttonText).toContain("Feature Planning");
    expect(buttonText).not.toContain("222");
    expect(buttonText).not.toMatch(/\d/);
    const labels = keyboard?.inline_keyboard?.flat().map((button: { text: string }) => button.text);
    expect(labels).toHaveLength(3);
    expect(labels?.[1]).not.toBe(buttonText);
  });

  it("shows selected chat and topic ids before the edit-users quiz question", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          projectId: "p1",
          projectWorktree: "/repo",
          originChatId: 111,
          originThreadId: 1,
        },
      },
      "chat:111",
    );
    mocked.getTopicBinding.mockReturnValue({
      serverId: "staging",
      scopeKey: "222:2",
      chatId: 222,
      threadId: 2,
      sessionId: "s1",
      projectId: "p1",
      topicName: "Feature Planning",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      isRemote: true,
    });
    const reply = vi.fn();
    const ctx = {
      chat: { id: 111, type: "supergroup" },
      callbackQuery: { data: "remote_se:users:222:2" },
      answerCallbackQuery: mocked.answerCallbackQuery,
      reply,
    } as unknown as Context;
    const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");

    const handled = await handleRemoteSeCallback(ctx, {
      ensureEventSubscription: mocked.ensureEventSubscription,
    });

    expect(handled).toBe(true);
    expect(reply).toHaveBeenCalledTimes(2);
    expect(reply.mock.calls[0]?.[0]).toContain("222");
    expect(reply.mock.calls[0]?.[0]).toContain("2");
    expect(interactionManager.getSnapshot("chat:111")?.metadata).toMatchObject({
      stage: "remote_se:edit_users",
      editChatId: 222,
      editThreadId: 2,
    });
  });

  describe("remote session settings menu", () => {
    const binding = {
      serverId: "staging",
      scopeKey: "222:2",
      chatId: 222,
      threadId: 2,
      sessionId: "s1",
      projectId: "p1",
      topicName: "Feature Planning",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
      isRemote: true,
      allowedUserIds: [123],
      approvalMode: "local",
    } as const;

    async function click(
      data: string,
      bindingOverrides: Partial<typeof binding> = {},
      metadata: Record<string, unknown> = {},
    ) {
      const current = { ...binding, ...bindingOverrides };
      interactionManager.start(
        {
          kind: "custom",
          expectedInput: "callback",
          metadata: { projectId: "p1", projectWorktree: "/repo", originChatId: 111, ...metadata },
        },
        "chat:111",
      );
      mocked.getTopicBinding.mockReturnValue(current);
      mocked.getTopicSessionBindings.mockReturnValue({ "222:2": current });
      const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");
      const handled = await handleRemoteSeCallback(
        {
          chat: { id: 111, type: "supergroup" },
          callbackQuery: { data },
          answerCallbackQuery: mocked.answerCallbackQuery,
          editMessageText: mocked.editMessageText,
          editMessageReplyMarkup: vi.fn(),
          reply: vi.fn(),
        } as unknown as Context,
        { ensureEventSubscription: mocked.ensureEventSubscription },
      );
      return handled;
    }

    it("opens a details card with users, mode and the edit/delete/back actions", async () => {
      expect(await click("remote_se:edit:222:2")).toBe(true);

      const [text, options] = mocked.editMessageText.mock.calls[0] ?? [];
      expect(text).toContain("123");
      expect(text).toContain("local");
      const callbacks = JSON.stringify(options?.reply_markup);
      for (const action of [
        "remote_se:users:222:2",
        "remote_se:mode_menu:222:2",
        "remote_se:delete:222:2",
        "remote_se:action:list",
      ]) {
        expect(callbacks).toContain(action);
      }
    });

    it("saves the approval mode on the binding", async () => {
      expect(await click("remote_se:save_mode:222:2:admin")).toBe(true);

      expect(mocked.setTopicSessionBinding).toHaveBeenCalledWith(
        "222:2",
        expect.objectContaining({ approvalMode: "admin", allowedUserIds: [123] }),
      );
    });

    it("removes the binding on delete", async () => {
      expect(await click("remote_se:delete:222:2")).toBe(true);

      expect(mocked.clearTopicSessionBinding).toHaveBeenCalledWith("222:2", "remote_se_removed");
    });

    it("returns to the list from the details card", async () => {
      expect(await click("remote_se:action:list")).toBe(true);

      expect(JSON.stringify(mocked.editMessageText.mock.calls[0]?.[1]?.reply_markup)).toContain(
        "remote_se:edit:222:2",
      );
    });

    it("offers the commands editor on the details card", async () => {
      await click("remote_se:edit:222:2");

      const options = mocked.editMessageText.mock.calls[0]?.[1];
      expect(JSON.stringify(options?.reply_markup)).toContain("remote_se:commands:222:2");
    });

    it("opens the commands editor pre-filled with the binding's allowed commands", async () => {
      expect(await click("remote_se:commands:222:2", { allowedCommands: ["status"] })).toBe(true);

      expect(interactionManager.getSnapshot("chat:111")?.metadata).toMatchObject({
        stage: "remote_se:allowed_commands",
        editChatId: 222,
        editThreadId: 2,
        allowedCommands: ["status"],
      });
      const callbacks = JSON.stringify(mocked.editMessageText.mock.calls[0]?.[1]?.reply_markup);
      expect(callbacks).toContain("✅ /status");
      expect(callbacks).toContain("⬜ /goal");
    });

    it("treats a binding without allowedCommands as all commands enabled", async () => {
      expect(await click("remote_se:commands:222:2")).toBe(true);

      expect(interactionManager.getSnapshot("chat:111")?.metadata.allowedCommands).toEqual(
        getRemoteSelectableCommandNames(),
      );
    });

    it("toggles a command while editing without leaving the editor", async () => {
      const editMetadata = {
        stage: "remote_se:allowed_commands",
        editChatId: 222,
        editThreadId: 2,
        allowedCommands: ["goal", "status"],
      };
      const editMessageReplyMarkup = vi.fn();
      interactionManager.start(
        { kind: "custom", expectedInput: "callback", metadata: editMetadata },
        "chat:111",
      );
      const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");

      await handleRemoteSeCallback(
        {
          chat: { id: 111, type: "supergroup" },
          callbackQuery: { data: "remote_se:cmd:goal" },
          answerCallbackQuery: mocked.answerCallbackQuery,
          editMessageReplyMarkup,
        } as unknown as Context,
        { ensureEventSubscription: mocked.ensureEventSubscription },
      );

      expect(interactionManager.getSnapshot("chat:111")?.metadata).toMatchObject({
        stage: "remote_se:allowed_commands",
        allowedCommands: ["status"],
      });
      expect(editMessageReplyMarkup).toHaveBeenCalledTimes(1);
    });

    it("saves the selected commands on the binding when done is pressed while editing", async () => {
      expect(
        await click(
          "remote_se:cmd_done",
          {},
          {
            stage: "remote_se:allowed_commands",
            editChatId: 222,
            editThreadId: 2,
            allowedCommands: ["status"],
          },
        ),
      ).toBe(true);

      expect(mocked.setTopicSessionBinding).toHaveBeenCalledWith(
        "222:2",
        expect.objectContaining({ allowedCommands: ["status"], allowedUserIds: [123] }),
      );
      expect(interactionManager.getSnapshot("chat:111")).toBeNull();
      expect(mocked.editMessageText).toHaveBeenCalledWith(expect.stringContaining("✅"));
    });
  });

  describe("command selection step", () => {
    it("toggles a command in the wizard state and re-renders the keyboard", async () => {
      interactionManager.start(
        {
          kind: "custom",
          expectedInput: "callback",
          metadata: {
            stage: "remote_se:allowed_commands",
            allowedUserIds: [123],
            allowedCommands: ["goal", "status"],
          },
        },
        "chat:111",
      );
      const editMessageReplyMarkup = vi.fn();
      const ctx = {
        chat: { id: 111, type: "supergroup" },
        callbackQuery: { data: "remote_se:cmd:goal" },
        answerCallbackQuery: mocked.answerCallbackQuery,
        editMessageReplyMarkup,
      } as unknown as Context;
      const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");

      const handled = await handleRemoteSeCallback(ctx, {
        ensureEventSubscription: mocked.ensureEventSubscription,
      });

      expect(handled).toBe(true);
      expect(interactionManager.getSnapshot("chat:111")?.metadata.allowedCommands).toEqual([
        "status",
      ]);
      expect(editMessageReplyMarkup).toHaveBeenCalledTimes(1);
    });

    it("moves from command selection to the approval mode step", async () => {
      interactionManager.start(
        {
          kind: "custom",
          expectedInput: "callback",
          metadata: {
            stage: "remote_se:allowed_commands",
            allowedUserIds: [123],
            allowedCommands: ["status"],
          },
        },
        "chat:111",
      );
      const ctx = {
        chat: { id: 111, type: "supergroup" },
        callbackQuery: { data: "remote_se:cmd_done" },
        answerCallbackQuery: mocked.answerCallbackQuery,
        editMessageText: mocked.editMessageText,
      } as unknown as Context;
      const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");

      await handleRemoteSeCallback(ctx, {
        ensureEventSubscription: mocked.ensureEventSubscription,
      });

      expect(interactionManager.getSnapshot("chat:111")?.metadata.stage).toBe(
        "remote_se:approval_mode",
      );
      expect(interactionManager.getSnapshot("chat:111")?.metadata.allowedCommands).toEqual([
        "status",
      ]);
    });
  });

  it("creates the remote session on the selected OpenCode server", async () => {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          stage: "remote_se:approval_mode",
          projectId: "p1",
          projectWorktree: "/repo",
          targetChatId: 222,
          allowedUserIds: [123],
          originChatId: 111,
          originThreadId: 1,
        },
      },
      "chat:111",
    );
    const ctx = {
      chat: { id: 111, type: "supergroup" },
      callbackQuery: { data: "remote_se:mode:admin" },
      answerCallbackQuery: mocked.answerCallbackQuery,
      editMessageText: mocked.editMessageText,
      api: {
        createForumTopic: mocked.createForumTopic,
        sendMessage: mocked.sendMessage,
      },
    } as unknown as Context;
    const { handleRemoteSeCallback } = await import("../../../src/bot/commands/remote_se.js");

    const handled = await handleRemoteSeCallback(ctx, {
      ensureEventSubscription: mocked.ensureEventSubscription,
    });

    expect(handled).toBe(true);
    expect(mocked.getClientForScope).toHaveBeenCalledWith("chat:111");
    expect(mocked.sessionCreate).toHaveBeenCalledWith({ location: { directory: "/repo" } });
    expect(mocked.setCurrentSession).toHaveBeenCalledWith(
      {
        id: "s1",
        title: "Remote session",
        directory: "/repo",
        serverId: "staging",
      },
      "222:2",
    );
    expect(mocked.registerTopicSessionBinding).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: "staging", sessionId: "s1" }),
    );
    expect(mocked.ensureEventSubscription).toHaveBeenCalledWith("staging", "/repo");
    expect(mocked.summarySetSession).toHaveBeenCalledWith({
      serverId: "staging",
      sessionId: "s1",
    });
    expect(mocked.setTopicSessionBinding).toHaveBeenCalledWith(
      "222:2",
      expect.objectContaining({
        serverId: "staging",
        isRemote: true,
        allowedUserIds: [123],
        approvalMode: "admin",
      }),
    );
    expect(mocked.setGroupAllowedUserIds).toHaveBeenCalledWith(222, [123]);
  });
});
