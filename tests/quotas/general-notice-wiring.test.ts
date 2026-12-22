import { beforeEach, describe, expect, it, vi } from "vitest";

// Fake config target only. No real chat IDs in tests.
const mocked = vi.hoisted(() => ({
  quotaRouting: { generalChatId: undefined as number | undefined, generalThreadId: undefined as number | undefined },
}));

vi.mock("../../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/config.js")>();
  return { ...actual, config: { ...actual.config, quotaRouting: mocked.quotaRouting } };
});

import { __resetSettingsForTests, getQuotaRoutingState, selectQuotaProfile } from "../../src/settings/manager.js";
import {
  getGeneralQuotaTarget,
  notifyGeneralQuotaProfileChange,
  renderProfileNotice,
} from "../../src/quotas/general-notice-wiring.js";

const FAKE_TARGET = { chatId: -100999, threadId: 1 };

function sink() {
  const sent: Array<{ chatId: number; threadId: number; text: string }> = [];
  const send = async (target: { chatId: number; threadId: number }, text: string) => {
    sent.push({ chatId: target.chatId, threadId: target.threadId, text });
  };
  return { sent, send };
}

describe("explicit General target from config", () => {
  beforeEach(() => {
    mocked.quotaRouting.generalChatId = undefined;
    mocked.quotaRouting.generalThreadId = undefined;
  });

  it("is undefined unless both keys are set", () => {
    expect(getGeneralQuotaTarget()).toBeUndefined();
    mocked.quotaRouting.generalChatId = -100999;
    expect(getGeneralQuotaTarget()).toBeUndefined();
    mocked.quotaRouting.generalThreadId = 1;
    expect(getGeneralQuotaTarget()).toEqual(FAKE_TARGET);
  });
});

describe("manual /quotas change reaches General (fake Telegram)", () => {
  beforeEach(() => __resetSettingsForTests());

  it("sends exactly one notice for a real profile change", async () => {
    const out = sink();
    const changed = await selectQuotaProfile("economy");
    expect(changed).toBe(true);
    await notifyGeneralQuotaProfileChange({ changed, target: FAKE_TARGET, send: out.send, from: "balanced", to: "economy" });
    expect(out.sent).toHaveLength(1);
    expect(out.sent[0]).toMatchObject({ chatId: -100999, threadId: 1 });
    expect(out.sent[0].text).toContain("economy");
  });

  it("sends nothing for a no-op selection of the current profile", async () => {
    const out = sink();
    const changed = await selectQuotaProfile("balanced");
    expect(changed).toBe(false);
    await notifyGeneralQuotaProfileChange({ changed, target: FAKE_TARGET, send: out.send, from: "balanced", to: "balanced" });
    expect(out.sent).toHaveLength(0);
  });

  it("records target-unconfigured and sends nothing when the target is unset", async () => {
    const out = sink();
    const changed = await selectQuotaProfile("economy");
    await notifyGeneralQuotaProfileChange({ changed, target: undefined, send: out.send, from: "balanced", to: "economy" });
    expect(out.sent).toHaveLength(0);
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("target-unconfigured");
  });

  it("renders the profile change from its pending record", () => {
    expect(renderProfileNotice({ from: "balanced", to: "economy" })).toContain("economy");
  });
});
