import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Context } from "grammy";

const getOrchestrationSettings = vi.hoisted(() => vi.fn());

vi.mock("../../src/settings/manager.js", () => ({ getOrchestrationSettings }));

import { applyOrchestratorGoalMarker } from "../../src/bot/orchestration-goal.js";
import { GOAL_MARKER_CLOSE, GOAL_MARKER_OPEN } from "../../src/orchestration/manager.js";

const bot = {
  api: {},
  botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" },
} as unknown as Bot<Context>;
const target = { chatId: -100, threadId: 7, scopeKey: "-100:7:group-topic" };

describe("applyOrchestratorGoalMarker", () => {
  const goalCommand = vi.fn(async () => {});

  beforeEach(() => {
    goalCommand.mockClear();
    getOrchestrationSettings.mockReset();
  });

  it("runs /goal with the marker objective when orchestration and goal flow are on", async () => {
    getOrchestrationSettings.mockReturnValue({ enabled: true, permissionMode: "ask" });

    await applyOrchestratorGoalMarker({
      bot,
      goalCommand,
      target,
      messageKey: "s:ses:msg1",
      text: `ok ${GOAL_MARKER_OPEN}all tests pass${GOAL_MARKER_CLOSE}`,
    });

    expect(goalCommand).toHaveBeenCalledTimes(1);
    const ctx = goalCommand.mock.calls[0][0] as unknown as Context & { match: string };
    expect(ctx.match).toBe("all tests pass");
    expect(ctx.chat?.id).toBe(-100);
    expect(ctx.message?.message_thread_id).toBe(7);
  });

  it("handles the same message only once", async () => {
    getOrchestrationSettings.mockReturnValue({ enabled: true, permissionMode: "ask" });
    const params = {
      bot,
      goalCommand,
      target,
      messageKey: "s:ses:msg2",
      text: `${GOAL_MARKER_OPEN}x${GOAL_MARKER_CLOSE}`,
    };

    await applyOrchestratorGoalMarker(params);
    await applyOrchestratorGoalMarker(params);

    expect(goalCommand).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["orchestration is off", { enabled: false, permissionMode: "ask" }],
    ["goal flow is off", { enabled: true, permissionMode: "ask", goalFlow: false }],
    ["settings are missing", undefined],
  ])("ignores the marker when %s", async (_name, settings) => {
    getOrchestrationSettings.mockReturnValue(settings);

    await applyOrchestratorGoalMarker({
      bot,
      goalCommand,
      target,
      messageKey: `s:ses:${_name}`,
      text: `${GOAL_MARKER_OPEN}x${GOAL_MARKER_CLOSE}`,
    });

    expect(goalCommand).not.toHaveBeenCalled();
  });

  it("ignores messages without a marker", async () => {
    getOrchestrationSettings.mockReturnValue({ enabled: true, permissionMode: "ask" });

    await applyOrchestratorGoalMarker({
      bot,
      goalCommand,
      target,
      messageKey: "s:ses:m3",
      text: "plain",
    });

    expect(goalCommand).not.toHaveBeenCalled();
  });
});
