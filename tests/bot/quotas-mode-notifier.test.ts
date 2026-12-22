import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deliverGeneralQuotaNotice,
  type GeneralQuotaTarget,
} from "../../src/quotas/general-notice.js";
import { notifyGeneralQuotaProfileChange } from "../../src/quotas/general-notice-wiring.js";
import { __resetSettingsForTests, getQuotaRoutingState, selectQuotaProfile } from "../../src/settings/manager.js";

// Fake Telegram sink only. Ids are invented test values, not the real General chat.
const TARGET: GeneralQuotaTarget = { chatId: -1001, threadId: 1 };

function fakeSink() {
  const sent: Array<{ target: GeneralQuotaTarget; text: string }> = [];
  const send = vi.fn(async (target: GeneralQuotaTarget, text: string) => {
    sent.push({ target, text });
  });
  return { send, sent };
}

beforeEach(() => {
  __resetSettingsForTests();
});

describe("AC-4 one General notice per real profile change (behavior, fake sink)", () => {
  it("a real change sends exactly one notice to the explicit General target", async () => {
    const sink = fakeSink();
    const changed = await selectQuotaProfile("economy", "-1001:5");
    await notifyGeneralQuotaProfileChange({ changed, target: TARGET, send: sink.send, from: "balanced", to: "economy" });

    expect(sink.send).toHaveBeenCalledTimes(1);
    expect(sink.sent[0]!.target).toEqual(TARGET);
    expect(sink.sent[0]!.text).toContain("economy");
  });

  it("a no-op selection sends nothing", async () => {
    const sink = fakeSink();
    const changed = await selectQuotaProfile("balanced");
    expect(changed).toBe(false);
    await notifyGeneralQuotaProfileChange({ changed, target: TARGET, send: sink.send, from: "balanced", to: "balanced" });
    expect(sink.send).not.toHaveBeenCalled();
  });

  it("the same transition is delivered once even when processed twice", async () => {
    const sink = fakeSink();
    await selectQuotaProfile("claude-primary");
    await deliverGeneralQuotaNotice({ target: TARGET, send: sink.send, render: () => "x" });
    await deliverGeneralQuotaNotice({ target: TARGET, send: sink.send, render: () => "x" });
    expect(sink.send).toHaveBeenCalledTimes(1);
    expect(getQuotaRoutingState().deliveredTransitionIds?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("with no General target configured, nothing is sent and the outcome is recorded", async () => {
    const sink = fakeSink();
    await selectQuotaProfile("economy", "-1001:5");
    await notifyGeneralQuotaProfileChange({ changed: true, target: undefined, send: sink.send, from: "balanced", to: "economy" });
    expect(sink.send).not.toHaveBeenCalled();
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("target-unconfigured");
  });

  it("a delivery error is recorded as failed and is not rerouted to another chat", async () => {
    const send = vi.fn(async () => {
      throw new Error("telegram down");
    });
    await selectQuotaProfile("economy", "-1001:5");
    const outcome = await deliverGeneralQuotaNotice({ target: TARGET, send, render: () => "x" });
    expect(outcome).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(TARGET, expect.any(String));
    expect(getQuotaRoutingState().lastNoticeStatus).toBe("failed");
  });
});
