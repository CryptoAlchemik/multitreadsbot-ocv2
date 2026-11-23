import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeMode } from "../../src/runtime/mode.js";
import { muteServerAvailabilityNotifications } from "../../src/settings/manager.js";
const mockedMute = vi.hoisted(() => vi.fn());

vi.mock("../../src/settings/manager.js", () => ({
  muteServerAvailabilityNotifications: mockedMute,
}));

import { handleServerMonitorMuteCallback } from "../../src/server-monitor/mute-handler.js";

describe("server-monitor/mute-handler", () => {
  beforeEach(() => {
    process.env.OPENCODE_TELEGRAM_HOME = "/tmp/server-monitor-mute-test";
    setRuntimeMode("installed");
    mockedMute.mockReset();
  });

  it("mutes the active incident from a matching callback", async () => {
    mockedMute.mockReturnValue(true);
    const answerCallbackQuery = vi.fn();
    const handled = await handleServerMonitorMuteCallback({
      callbackQuery: { data: "server-monitor:mute:remote-one" },
      answerCallbackQuery,
    } as never);

    expect(handled).toBe(true);
    expect(muteServerAvailabilityNotifications).toHaveBeenCalledWith("remote-one");
    expect(answerCallbackQuery).toHaveBeenCalledWith({
      text: "Reminders muted until this server recovers.",
    });
  });
});
