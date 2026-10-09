import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { COMMAND_DEFINITIONS } from "../../src/bot/commands/definitions.js";
import { buildDevopsKeyboard, DEVOPS_CALLBACKS } from "../../src/devops/keyboard.js";
import { handleDevopsCommand } from "../../src/bot/commands/devops.js";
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
