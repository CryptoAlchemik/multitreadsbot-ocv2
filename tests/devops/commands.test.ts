import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { COMMAND_DEFINITIONS } from "../../src/bot/commands/definitions.js";
import { buildDevopsKeyboard, DEVOPS_CALLBACKS } from "../../src/devops/keyboard.js";
import {
  handleDevopsCallback,
  handleDevopsCommand,
  handleDevopsDiscoverCommand,
  handleDevopsGuideCommand,
  handleDevopsStatusCommand,
  handleDevopsSyncCommand,
  handleDevopsTasksCommand,
} from "../../src/bot/commands/devops.js";
import type { GithubSyncResult } from "../../src/devops/types.js";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";

describe("Devops Commands Definitions", () => {
  it("registers devops commands in definitions", () => {
    const commands = COMMAND_DEFINITIONS.map((c) => c.command);
    expect(commands).toContain("devops");
    expect(commands).toContain("devops_check");
    expect(commands).toContain("devops_sync");
    expect(commands).toContain("devops_report");
  });
});

describe("Devops Inline Keyboard", () => {
  it("builds inline keyboard with expected action buttons", () => {
    const keyboard = buildDevopsKeyboard();
    expect(keyboard).toBeDefined();
    expect(DEVOPS_CALLBACKS.CHECK).toBe("devops:check");
    expect(DEVOPS_CALLBACKS.SYNC).toBe("devops:sync");
    expect(DEVOPS_CALLBACKS.REPORT).toBe("devops:report");
    expect(DEVOPS_CALLBACKS.REFRESH).toBe("devops:refresh");
  });
});

describe("handleDevopsCommand", () => {
  let mockCtx: any;
  let mockTopicManager: any;

  beforeEach(() => {
    setRuntimeLocale("en");
    mockCtx = {
      chat: { id: 123456 },
      reply: vi.fn().mockResolvedValue(true),
    };
    mockTopicManager = {
      ensureTopicExists: vi.fn().mockResolvedValue(888),
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
    };
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("ensures topic and responds with navigation link/message", async () => {
    await handleDevopsCommand(mockCtx, mockTopicManager);
    expect(mockTopicManager.ensureTopicExists).toHaveBeenCalled();
    expect(mockCtx.reply).toHaveBeenCalledWith(
      expect.stringContaining("DevOps"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });
});

function syncResult(overrides: Partial<GithubSyncResult> = {}): GithubSyncResult {
  return {
    dryRun: true,
    created: 0,
    updated: 0,
    skipped: 0,
    errors: 0,
    unchanged: 0,
    changes: [],
    issuesDisabled: [],
    errorLines: [],
    rawOutput: "",
    ...overrides,
  };
}

describe("devops CLI command coverage", () => {
  let ctx: any;
  let client: any;
  let topicManager: any;
  let scheduler: any;

  beforeEach(() => {
    setRuntimeLocale("en");
    ctx = {
      chat: { id: 1 },
      reply: vi.fn().mockResolvedValue(true),
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      callbackQuery: undefined,
    };
    client = {
      status: vi.fn(),
      discover: vi.fn(),
      extractTasks: vi.fn().mockResolvedValue({ extractedTasks: 5, byStatus: {}, withoutRepo: 0, rawOutput: "" }),
      syncGithubPreview: vi.fn(),
      syncGithubLive: vi.fn(),
      generateReport: vi.fn(),
    };
    topicManager = {
      ensureTopicExists: vi.fn().mockResolvedValue(888),
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
      sendAlert: vi.fn().mockResolvedValue(true),
    };
    scheduler = { triggerCheckNow: vi.fn() };
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  const lastReplyText = (): string => ctx.reply.mock.calls.at(-1)[0];

  it("registers every CLI-backed command", () => {
    const commands = COMMAND_DEFINITIONS.map((c) => c.command);
    for (const command of ["devops_guide", "devops_status", "devops_discover", "devops_tasks"]) {
      expect(commands).toContain(command);
    }
  });

  it("guide explains the step order", async () => {
    await handleDevopsGuideCommand(ctx);
    expect(lastReplyText()).toContain("/devops_discover");
    expect(lastReplyText()).toContain("/devops_sync");
  });

  it("status refreshes the dashboard and suggests a next step", async () => {
    client.status.mockResolvedValue({
      projects: 21,
      tasks: 32,
      blocked: 0,
      watchdogConfigPresent: true,
      systemdUnits: "2/4",
      lastSync: "never",
      rawOutput: "",
    });

    await handleDevopsStatusCommand(ctx, client, topicManager);

    expect(topicManager.updatePinnedDashboard).toHaveBeenCalled();
    expect(lastReplyText()).toContain("21");
    expect(lastReplyText()).toContain("systemd");
  });

  it("discover reports repo coverage", async () => {
    client.discover.mockResolvedValue({ projects: 21, withRepo: 19, withoutRepo: 2, rawOutput: "" });

    await handleDevopsDiscoverCommand(ctx, client);

    expect(lastReplyText()).toContain("19");
    expect(lastReplyText()).toContain("/devops_tasks");
  });

  it("tasks shows the status breakdown", async () => {
    client.extractTasks.mockResolvedValue({
      extractedTasks: 32,
      byStatus: { done: 27, todo: 1 },
      withoutRepo: 13,
      rawOutput: "",
    });

    await handleDevopsTasksCommand(ctx, client);

    expect(lastReplyText()).toContain("done=27");
  });

  it("sync preview offers a confirm button only when something would change", async () => {
    client.syncGithubPreview.mockResolvedValue(syncResult({ created: 1, changes: ["alice/app Task"] }));
    await handleDevopsSyncCommand(ctx, client);
    expect(ctx.reply.mock.calls.at(-1)[1]).toHaveProperty("reply_markup");

    client.syncGithubPreview.mockResolvedValue(syncResult({ unchanged: 3 }));
    await handleDevopsSyncCommand(ctx, client);
    expect(ctx.reply.mock.calls.at(-1)[1]).not.toHaveProperty("reply_markup");
  });

  it("live sync callback removes the button, syncs and alerts the topic", async () => {
    ctx.callbackQuery = { data: DEVOPS_CALLBACKS.SYNC_LIVE };
    client.syncGithubLive.mockResolvedValue(
      syncResult({ dryRun: false, created: 1, changes: ["alice/app https://x/1"] }),
    );

    const handled = await handleDevopsCallback(ctx, { client, topicManager, scheduler });

    expect(handled).toBe(true);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalled();
    expect(client.syncGithubLive).toHaveBeenCalled();
    expect(topicManager.sendAlert).toHaveBeenCalled();
  });

  it("shows the CLI error tail when a command fails", async () => {
    client.discover.mockRejectedValue(new Error("Command failed\nboom <details>"));

    await handleDevopsDiscoverCommand(ctx, client);

    expect(lastReplyText()).toContain("boom &lt;details&gt;");
  });

  it("ignores foreign callbacks", async () => {
    ctx.callbackQuery = { data: "other:thing" };
    expect(await handleDevopsCallback(ctx, { client, topicManager, scheduler })).toBe(false);
  });

  it("handles model research callback and launches prompt", async () => {
    const nonce = "0123456789abcdef";
    ctx.callbackQuery = {
      data: `devops:model_research:${nonce}`,
      message: { message_thread_id: 1720, message_id: 55 },
    };
    ctx.chat = { id: -1001, type: "supergroup" };
    ctx.from = { id: 12345 };

    const settingsMod = await import("../../src/settings/manager.js");
    vi.spyOn(settingsMod, "getDevopsSettings").mockReturnValue({
      enabled: true,
      checkIntervalMinutes: 10,
      chatId: -1001,
      threadId: 1720,
    });

    const storeMock = {
      claim: vi.fn().mockReturnValue({
        nonce,
        actorId: 12345,
        chatId: -1001,
        threadId: 1720,
        messageId: 55,
        models: ["gemini-4-carbon-high"],
      }),
      setState: vi.fn(),
    };
    scheduler.modelResearchStore = storeMock;

    const oneShotMod = await import("../../src/opencode/one-shot.js");
    vi.spyOn(oneShotMod, "runOneShotPrompt").mockResolvedValue("Report contents");

    const handled = await handleDevopsCallback(ctx, { client, topicManager, scheduler });

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("Запускаю") }));
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalledWith({ reply_markup: undefined });
    expect(topicManager.sendAlert).toHaveBeenCalledWith(expect.stringContaining("Запущено исследование"));
  });

  it("rejects expired or already claimed model research callback", async () => {
    const nonce = "0123456789abcdef";
    ctx.callbackQuery = {
      data: `devops:model_research:${nonce}`,
      message: { message_thread_id: 1720, message_id: 55 },
    };
    ctx.chat = { id: -1001, type: "supergroup" };
    ctx.from = { id: 12345 };

    const settingsMod = await import("../../src/settings/manager.js");
    vi.spyOn(settingsMod, "getDevopsSettings").mockReturnValue({
      enabled: true,
      checkIntervalMinutes: 10,
      chatId: -1001,
      threadId: 1720,
    });

    const storeMock = {
      claim: vi.fn().mockReturnValue(null),
      setState: vi.fn(),
    };
    scheduler.modelResearchStore = storeMock;

    const handled = await handleDevopsCallback(ctx, { client, topicManager, scheduler });

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("Запрос устарел") }));
  });
});
