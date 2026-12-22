import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandContext, Context } from "grammy";

// Fake config target: set per test through this object. No real chat ID in the repo.
const mocked = vi.hoisted(() => ({
  quotaRouting: { generalChatId: undefined as number | undefined, generalThreadId: undefined as number | undefined },
  allowedUserIds: [7],
}));

vi.mock("../../../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/config.js")>();
  return {
    ...actual,
    config: {
      ...actual.config,
      quotaRouting: mocked.quotaRouting,
      telegram: { ...actual.config.telegram, allowedUserIds: mocked.allowedUserIds },
    },
  };
});

import { handleQuotasCommand } from "../../../src/bot/commands/quotas.js";
import { __resetSettingsForTests, getQuotaRoutingState } from "../../../src/settings/manager.js";
import { setRuntimeLocale } from "../../../src/i18n/index.js";

function ctxFor(match: string, sendMessage: ReturnType<typeof vi.fn>) {
  return {
    match,
    from: { id: 7 },
    reply: vi.fn().mockResolvedValue(true),
    api: { sendMessage },
  } as unknown as CommandContext<Context>;
}

describe("/quotas profile change sends one General notice (fake Telegram)", () => {
  beforeEach(() => {
    __resetSettingsForTests();
    setRuntimeLocale("en");
    mocked.quotaRouting.generalChatId = -100999;
    mocked.quotaRouting.generalThreadId = 1;
  });

  it("sends exactly one notice to the configured General thread for a real change", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    await handleQuotasCommand(ctxFor("3", sendMessage));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(-100999, expect.any(String), { message_thread_id: 1 });
    expect(getQuotaRoutingState().configuredProfile).toBe("economy");
  });

  it("sends nothing when the selected profile is already configured", async () => {
    const sendMessage = vi.fn().mockResolvedValue({});
    await handleQuotasCommand(ctxFor("2", sendMessage));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("records target-unconfigured and sends nothing when the target is unset", async () => {
    mocked.quotaRouting.generalChatId = undefined;
    const sendMessage = vi.fn().mockResolvedValue({});
    await handleQuotasCommand(ctxFor("1", sendMessage));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("target-unconfigured");
  });
});
