import type { Context } from "grammy";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { interactionManager } from "../../../src/interaction/manager.js";
import { getScopeKeyFromContext } from "../../../src/bot/scope.js";
import { addServer } from "../../../src/server/onboarding/service.js";
import * as sshConfig from "../../../src/server/onboarding/ssh-config.js";

vi.mock("../../../src/server/onboarding/service.js", () => ({
  addServer: vi.fn(),
}));

const mockedAddServer = vi.mocked(addServer);

function createCommandContext(match: string): Context {
  return {
    match,
    chat: { id: 101, type: "supergroup" },
    message: { text: `/server ${match}` },
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function createTextContext(text: string): Context {
  return {
    chat: { id: 101, type: "supergroup" },
    message: { text },
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

function createRestoreCallbackContext(
  chatId: number,
  chatType: "private" | "supergroup",
  threadId: number | null,
): Context {
  const chat = chatType === "supergroup"
    ? { id: chatId, type: chatType, is_forum: true }
    : { id: chatId, type: chatType };
  return {
    chat,
    callbackQuery: {
      data: "restore:bot_mode:disable",
      message: {
        message_id: 900,
        ...(threadId === null ? {} : { message_thread_id: threadId, is_topic_message: true }),
      },
    } as Context["callbackQuery"],
    reply: vi.fn().mockResolvedValue(undefined),
    replyWithDocument: vi.fn().mockResolvedValue(undefined),
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    editMessageReplyMarkup: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 901 }),
      sendDocument: vi.fn().mockResolvedValue({ message_id: 902 }),
    },
  } as unknown as Context;
}

describe("bot/commands/server", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup", "chat:101");
    mockedAddServer.mockReset();
    vi.restoreAllMocks();
  });

  test("/server without arg prompts for alias or IP and starts interaction", async () => {
    const ctx = createCommandContext("");
    const { serverCommand } = await import("../../../src/bot/commands/server.js");

    await serverCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("/server"));
    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.kind).toBe("custom");
    expect(state?.metadata.stage).toBe("alias_or_ip");
  });

  test("/server with existing alias directly shows restore selection", async () => {
    vi.spyOn(sshConfig, "findSshAlias").mockResolvedValue({
      found: true,
      alias: "my-existing-server",
      hostName: "198.51.100.25",
      identityFile: "/root/.ssh/id_rsa",
    });

    const ctx = createCommandContext("my-existing-server");
    const { serverCommand } = await import("../../../src/bot/commands/server.js");

    await serverCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("my-existing-server"));
    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.stage).toBe("restore_selection");
  });

  test("/server with unknown alias notifies and prompts for IP", async () => {
    vi.spyOn(sshConfig, "findSshAlias").mockResolvedValue({ found: false });

    const ctx = createCommandContext("unknown-alias");
    const { serverCommand } = await import("../../../src/bot/commands/server.js");

    await serverCommand(ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("unknown-alias"));
    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.stage).toBe("ip_prompt");
    expect(state?.metadata.alias).toBe("unknown-alias");
  });

  test("/server treats restore as an alias rather than a subcommand", async () => {
    vi.spyOn(sshConfig, "findSshAlias").mockResolvedValue({ found: false });

    const ctx = createCommandContext("restore");
    const { serverCommand } = await import("../../../src/bot/commands/server.js");

    await serverCommand(ctx as never);

    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.stage).toBe("ip_prompt");
    expect(state?.metadata.alias).toBe("restore");
  });

  test("full multi-step flow when alias is unknown: prompt alias -> enter IP -> enter key -> shows restore selection", async () => {
    vi.spyOn(sshConfig, "findSshAlias").mockResolvedValue({ found: false });

    const ctx1 = createCommandContext("");
    const { serverCommand, handleServerOnboardingText } = await import(
      "../../../src/bot/commands/server.js"
    );
    await serverCommand(ctx1 as never);

    // Step 1: user sends alias name
    const ctx2 = createTextContext("new-vps");
    let handled = await handleServerOnboardingText(ctx2);
    expect(handled).toBe(true);
    expect(ctx2.reply).toHaveBeenCalledWith(expect.stringContaining("new-vps"));
    expect(interactionManager.getSnapshot("chat:101")?.metadata.stage).toBe("ip_prompt");

    // Step 2: user sends IP address
    const ctx3 = createTextContext("203.0.113.88");
    handled = await handleServerOnboardingText(ctx3);
    expect(handled).toBe(true);
    expect(ctx3.reply).toHaveBeenCalledWith(expect.stringContaining("203.0.113.88"));
    expect(interactionManager.getSnapshot("chat:101")?.metadata.stage).toBe("key_path");

    // Step 3: user sends SSH key path
    const ctx4 = createTextContext("/root/.ssh/id_ed25519");
    handled = await handleServerOnboardingText(ctx4);
    expect(handled).toBe(true);

    const state = interactionManager.getSnapshot("chat:101");
    expect(state?.metadata.stage).toBe("restore_selection");
  });

  test("non onboarding text is ignored", async () => {
    const ctx = createTextContext("hello");
    const { handleServerOnboardingText } = await import("../../../src/bot/commands/server.js");

    await expect(handleServerOnboardingText(ctx)).resolves.toBe(false);
    expect(mockedAddServer).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "regular chat",
      chatId: 777,
      chatType: "private" as const,
      threadId: null,
      threadOptions: {},
    },
    {
      name: "General topic",
      chatId: -100777,
      chatType: "supergroup" as const,
      threadId: 1,
      threadOptions: {},
    },
    {
      name: "forum topic",
      chatId: -100777,
      chatType: "supergroup" as const,
      threadId: 42,
      threadOptions: { message_thread_id: 42 },
    },
  ])("routes restore progress and errors to the invocation $name", async ({ chatId, chatType, threadId, threadOptions }) => {
    const ctx = createRestoreCallbackContext(chatId, chatType, threadId);
    const scopeKey = getScopeKeyFromContext(ctx);
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: {
          flow: "server_onboarding",
          stage: "restore_selection",
          ip: "203.0.113.10",
          selected: ["hermes"],
          useGit: false,
        },
      },
      scopeKey,
    );
    mockedAddServer.mockImplementation(async (_request, deps) => {
      await deps?.onProgress?.({ stage: "restore", message: "hermes-diagnostics: restore ready" });
      return {
        success: false,
        stage: "restore_failed",
        error: "restore failed",
      };
    });
    const { handleServerOnboardingCallback } = await import("../../../src/bot/commands/server.js");

    await expect(handleServerOnboardingCallback(ctx)).resolves.toBe(true);

    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      chatId,
      expect.stringContaining("Adding server"),
      threadOptions,
    );
    expect(ctx.api.sendDocument).toHaveBeenCalledWith(
      chatId,
      expect.anything(),
      expect.objectContaining({
        caption: expect.stringContaining("hermes-diagnostics"),
        parse_mode: "Markdown",
        ...threadOptions,
      }),
    );
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      chatId,
      expect.stringContaining("restore failed"),
      threadOptions,
    );
  });

  test("routes restore success to the callback forum topic", async () => {
    const ctx = createRestoreCallbackContext(-100777, "supergroup", 42);
    const scopeKey = getScopeKeyFromContext(ctx);
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        metadata: { flow: "server_onboarding", stage: "restore_selection", ip: "203.0.113.10" },
      },
      scopeKey,
    );
    mockedAddServer.mockResolvedValue({
      success: true,
      dryRun: false,
      passwordEnv: "OPENCODE_SERVER_TEST_PASSWORD",
      server: {
        id: "test-server",
        name: "Test server",
        enabled: true,
        api: { url: "https://203.0.113.10" },
        management: { mode: "external" },
      },
    });
    const { handleServerOnboardingCallback } = await import("../../../src/bot/commands/server.js");

    await expect(handleServerOnboardingCallback(ctx)).resolves.toBe(true);

    expect(ctx.api.sendMessage).toHaveBeenLastCalledWith(
      -100777,
      expect.stringContaining("Test server"),
      { message_thread_id: 42 },
    );
  });
});
