import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import { profileSessionToken } from "../../../src/bot/handlers/orchestration.js";

const mocks = vi.hoisted(() => ({
  getModelSelectionLists: vi.fn(),
  getOrchestrationSettings: vi.fn(),
  setOrchestrationSettings: vi.fn(),
  getCurrentSession: vi.fn(),
  getSessionModelProfileOverride: vi.fn(),
  setSessionModelProfileOverride: vi.fn(),
}));

vi.mock("../../../src/model/manager.js", () => ({
  getModelSelectionLists: mocks.getModelSelectionLists,
  getStoredModel: vi.fn(() => ({ providerID: "x", modelID: "y", variant: "default" })),
}));
vi.mock("../../../src/settings/manager.js", () => ({
  ORCHESTRATION_PERMISSION_CATEGORIES: ["edit", "shell", "web", "external_directory"],
  getOrchestrationSettings: mocks.getOrchestrationSettings,
  setOrchestrationSettings: mocks.setOrchestrationSettings,
  getSessionModelProfileOverride: mocks.getSessionModelProfileOverride,
  setSessionModelProfileOverride: mocks.setSessionModelProfileOverride,
}));
vi.mock("../../../src/session/manager.js", () => ({ getCurrentSession: mocks.getCurrentSession }));
vi.mock("../../../src/server/client-scope.js", () => ({ getClientForServer: vi.fn() }));
vi.mock("../../../src/orchestration/manager.js", () => ({
  formatSubagentModelReference: vi.fn(
    (m: { providerID: string; modelID: string }) => `${m.providerID}/${m.modelID}`,
  ),
  resolveCustomPermissions: vi.fn(() => ({})),
  syncSessionOrchestration: vi.fn(),
}));
vi.mock("../../../src/keyboard/manager.js", () => ({
  keyboardManager: { getState: vi.fn(), getContextInfo: vi.fn() },
}));
vi.mock("../../../src/bot/utils/keyboard.js", () => ({
  createMainKeyboard: vi.fn(),
  getMainKeyboardOptionsForScope: vi.fn(),
}));
vi.mock("../../../src/agent/manager.js", () => ({ getStoredAgent: vi.fn() }));
vi.mock("../../../src/variant/manager.js", () => ({ formatVariantForButton: vi.fn() }));
vi.mock("../../../src/bot/handlers/inline-menu.js", () => ({
  appendInlineMenuCancelButton: (keyboard: unknown) => keyboard,
  clearActiveInlineMenu: vi.fn(),
  ensureActiveInlineMenu: vi.fn(async () => true),
  replyWithInlineMenu: vi.fn(),
}));
vi.mock("../../../src/utils/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  __resetOrchestrationDraftsForTests,
  handleOrchestrationCallback,
} from "../../../src/bot/handlers/orchestration.js";

type Button = { text: string; callback_data: string };

function createCtx(data: string) {
  const editMessageText = vi.fn(async () => {});
  const ctx = {
    callbackQuery: { data },
    chat: { id: 1, type: "private" },
    message: undefined,
    answerCallbackQuery: vi.fn(async () => {}),
    editMessageText,
  } as unknown as Context;
  return { ctx, editMessageText };
}

function buttons(editMessageText: ReturnType<typeof vi.fn>): Button[] {
  const options = editMessageText.mock.calls.at(-1)?.[1] as {
    reply_markup: { inline_keyboard: Button[][] };
  };
  return options.reply_markup.inline_keyboard.flat();
}

const manyOpenai = Array.from({ length: 50 }, (_, i) => ({
  providerID: "openai",
  modelID: `m${i}`,
}));

describe("orchestration model picker", () => {
  beforeEach(() => {
    __resetOrchestrationDraftsForTests();
    mocks.getOrchestrationSettings.mockReturnValue(undefined);
    mocks.getCurrentSession.mockReturnValue({ serverId: "tenant-a", id: "session-a" });
    mocks.getSessionModelProfileOverride.mockResolvedValue(undefined);
    mocks.setSessionModelProfileOverride.mockResolvedValue(undefined);
    mocks.getModelSelectionLists.mockResolvedValue({
      favorites: [{ providerID: "anthropic", modelID: "claude" }],
      recent: [{ providerID: "google", modelID: "gemini" }],
      available: manyOpenai,
    });
  });

  it("sets profile only for callback session and rejects stale session callbacks", async () => {
    const ctx = createCtx(`orch:profile:set:economy:${profileSessionToken({ serverId: "tenant-a", id: "session-a" })}`);
    await handleOrchestrationCallback(ctx.ctx);
    expect(mocks.setSessionModelProfileOverride).toHaveBeenCalledWith("tenant-a", "session-a", "economy");

    mocks.getCurrentSession.mockReturnValue({ serverId: "tenant-a", id: "session-b" });
    const stale = createCtx(`orch:profile:set:claude-primary:${profileSessionToken({ serverId: "tenant-a", id: "session-a" })}`);
    await handleOrchestrationCallback(stale.ctx);
    expect(mocks.setSessionModelProfileOverride).toHaveBeenCalledTimes(1);
  });

  it("profile callbacks stay within Telegram's 1-64 byte callback_data limit for long ids (H1)", async () => {
    const session = { serverId: `srv-${"s".repeat(200)}`, id: `ses_${"a".repeat(200)}` };
    mocks.getCurrentSession.mockReturnValue(session);
    const { ctx, editMessageText } = createCtx(`orch:profile:open:${profileSessionToken(session)}`);

    await handleOrchestrationCallback(ctx);

    const data = buttons(editMessageText)
      .map((button) => (button as { callback_data?: string }).callback_data ?? "")
      .filter((callbackData) => callbackData.startsWith("orch:profile:"));
    expect(data.length).toBe(4);
    for (const callbackData of data) {
      expect(Buffer.byteLength(callbackData, "utf8")).toBeLessThanOrEqual(64);
    }

    const set = createCtx(data[1]!);
    await handleOrchestrationCallback(set.ctx);
    expect(mocks.setSessionModelProfileOverride).toHaveBeenCalledWith(session.serverId, session.id, "balanced");
  });

  it("rejects a profile token minted for a different session", async () => {
    mocks.getCurrentSession.mockReturnValue({ serverId: "tenant-a", id: "session-a" });
    const foreign = profileSessionToken({ serverId: "tenant-a", id: "session-z" });
    await handleOrchestrationCallback(createCtx(`orch:profile:set:economy:${foreign}`).ctx);
    expect(mocks.setSessionModelProfileOverride).not.toHaveBeenCalled();
  });

  it("requires a current session and resets its profile to inherit", async () => {
    const token = profileSessionToken({ serverId: "tenant-a", id: "session-a" });
    mocks.getCurrentSession.mockReturnValue(null);
    await handleOrchestrationCallback(createCtx(`orch:profile:set:economy:${token}`).ctx);
    expect(mocks.setSessionModelProfileOverride).not.toHaveBeenCalled();

    mocks.getCurrentSession.mockReturnValue({ serverId: "tenant-a", id: "session-a" });
    await handleOrchestrationCallback(createCtx(`orch:profile:reset:${token}`).ctx);
    expect(mocks.setSessionModelProfileOverride).toHaveBeenLastCalledWith("tenant-a", "session-a", undefined);
  });

  it("first step lists sections and providers instead of every model", async () => {
    const { ctx, editMessageText } = createCtx("orch:enable");

    await handleOrchestrationCallback(ctx);

    const labels = buttons(editMessageText).map((b) => b.text);
    expect(labels.some((l) => l.includes("⭐"))).toBe(true);
    expect(labels.some((l) => l.includes("🕘"))).toBe(true);
    expect(labels.some((l) => l.includes("anthropic") && l.includes("(1)"))).toBe(true);
    expect(labels.some((l) => l.includes("openai") && l.includes("(50)"))).toBe(true);
    expect(labels.some((l) => l.includes("openai/m1"))).toBe(false);
  });

  it("provider section shows all of its models and a back button", async () => {
    await handleOrchestrationCallback(createCtx("orch:enable").ctx);
    const providers = ["anthropic", "google", "openai"];
    const { ctx, editMessageText } = createCtx(`orch:s:p${providers.indexOf("openai")}`);

    await handleOrchestrationCallback(ctx);

    const all = buttons(editMessageText);
    expect(all.filter((b) => b.text.includes("openai/m"))).toHaveLength(50);
    expect(all.at(-1)?.callback_data).toBe("orch:s:back");
  });

  it("favorites section marks models with a star and picking one moves to permissions", async () => {
    await handleOrchestrationCallback(createCtx("orch:enable").ctx);
    const section = createCtx("orch:s:fav");
    await handleOrchestrationCallback(section.ctx);

    const model = buttons(section.editMessageText).find((b) => b.text === "⭐ anthropic/claude");
    expect(model).toBeDefined();

    const pick = createCtx(model!.callback_data);
    await handleOrchestrationCallback(pick.ctx);

    const text = pick.editMessageText.mock.calls.at(-1)?.[0] as string;
    expect(text).toContain("anthropic/claude");
  });

  it("back returns to the first step", async () => {
    await handleOrchestrationCallback(createCtx("orch:enable").ctx);
    const { ctx, editMessageText } = createCtx("orch:s:back");

    await handleOrchestrationCallback(ctx);

    expect(buttons(editMessageText).some((b) => b.callback_data === "orch:m:default")).toBe(true);
  });
});
