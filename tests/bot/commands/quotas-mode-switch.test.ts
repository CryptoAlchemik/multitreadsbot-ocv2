import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandContext, Context } from "grammy";

// Fake config only. No real Telegram ids, no network, no model requests.
const mocked = vi.hoisted(() => ({
  allowedUserIds: [7] as number[],
  quotaRouting: { generalChatId: undefined as number | undefined, generalThreadId: undefined as number | undefined },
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

function ctxFor(match: string, fromId: number | undefined) {
  const reply = vi.fn().mockResolvedValue(true);
  const ctx = {
    match,
    from: fromId === undefined ? undefined : { id: fromId },
    reply,
    chat: { id: 1, type: "private" },
  } as unknown as CommandContext<Context>;
  return { ctx, reply };
}

beforeEach(() => {
  __resetSettingsForTests();
  mocked.allowedUserIds = [7];
  mocked.quotaRouting.generalChatId = undefined;
  mocked.quotaRouting.generalThreadId = undefined;
});

describe("AC-3 /quotas mode switch authorization and persistence (behavior)", () => {
  it("an authorized operator switches 1 -> claude-primary and 3 -> economy", async () => {
    const first = ctxFor("1", 7);
    await handleQuotasCommand(first.ctx);
    expect(getQuotaRoutingState().configuredProfile).toBe("claude-primary");

    const third = ctxFor("3", 7);
    await handleQuotasCommand(third.ctx);
    expect(getQuotaRoutingState().configuredProfile).toBe("economy");
  });

  it("an unauthorized user cannot change the mode and gets a refusal", async () => {
    const before = getQuotaRoutingState().configuredProfile;
    const { ctx, reply } = ctxFor("1", 999);
    await handleQuotasCommand(ctx);
    expect(getQuotaRoutingState().configuredProfile).toBe(before);
    expect(reply).toHaveBeenCalledWith("Only an authorized operator can change the global model profile.");
  });

  it("a message without a sender cannot change the mode", async () => {
    const before = getQuotaRoutingState().configuredProfile;
    const { ctx } = ctxFor("2", undefined);
    await handleQuotasCommand(ctx);
    expect(getQuotaRoutingState().configuredProfile).toBe(before);
  });

  it("invalid mode arguments do not mutate state", async () => {
    const before = getQuotaRoutingState();
    for (const bad of ["4", "0", "balanced", "1 2", ""]) {
      const { ctx } = ctxFor(bad, 7);
      await handleQuotasCommand(ctx);
    }
    expect(getQuotaRoutingState().configuredProfile).toBe(before.configuredProfile);
    expect(getQuotaRoutingState().transitionId).toBe(before.transitionId);
  });

  it("selecting the current mode is a no-op and does not change the transition", async () => {
    const { ctx: first } = ctxFor("2", 7);
    await handleQuotasCommand(first);
    const transitionAfterFirst = getQuotaRoutingState().transitionId;
    const { ctx: again } = ctxFor("2", 7);
    await handleQuotasCommand(again);
    expect(getQuotaRoutingState().transitionId).toBe(transitionAfterFirst);
  });
});
