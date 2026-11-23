import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatServerHealthNotificationMessage,
  notifyServerHealthTransition,
} from "../../src/server-monitor/notifier.js";
import type { ServerConfig } from "../../src/server/types.js";

const server: ServerConfig = {
  id: "server-her",
  name: "OpenCode her",
  enabled: true,
  api: { url: "https://89.167.23.99" },
  management: {
    mode: "stack",
    sshAlias: "her",
    stackScript: "/opt/opencode-stack.sh",
  },
};

describe("server-monitor/notifier", () => {
  const sendBotTextMock = vi.fn();

  beforeEach(() => {
    sendBotTextMock.mockReset();
  });

  it("formats down message with failover report", () => {
    const message = formatServerHealthNotificationMessage({
      kind: "down",
      server,
      failover: {
        success: true,
        output: "Current State: failover_active\nPrimary: DOWN",
      },
    });

    expect(message).toContain("OpenCode her");
    expect(message).toContain("https://89.167.23.99");
    expect(message).toContain("biohacking.biz");
    expect(message).toContain("failover_active");
  });

  it("formats up message with recovery details", () => {
    const message = formatServerHealthNotificationMessage({
      kind: "up",
      server,
      failover: {
        success: true,
        output: "Current State: primary\nPrimary: OK",
      },
    });

    expect(message).toContain("OpenCode her");
    expect(message).toContain("primary");
  });

  it("delivers notification to the configured primary chat General topic", async () => {
    await notifyServerHealthTransition(
      {
        kind: "down",
        server,
      },
      {
        api: {} as never,
        sendText: sendBotTextMock,
        resolvePrimaryChatId: () => -1003651303787,
      },
    );

    expect(sendBotTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: -1003651303787,
        text: expect.stringContaining("OpenCode her"),
        options: expect.objectContaining({ reply_markup: expect.anything() }),
        format: "raw",
      }),
    );
  });

  it("adds an incident mute button to down notifications only", async () => {
    await notifyServerHealthTransition(
      { kind: "down", server },
      {
        api: {} as never,
        sendText: sendBotTextMock,
        resolvePrimaryChatId: () => -1003651303787,
      },
    );

    expect(sendBotTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          reply_markup: expect.objectContaining({
            inline_keyboard: expect.arrayContaining([
              expect.arrayContaining([
                expect.objectContaining({
                  text: expect.any(String),
                  callback_data: `server-monitor:mute:${server.id}`,
                }),
              ]),
            ]),
          }),
        }),
      }),
    );
  });

  it("does not add a mute button to recovery notifications", async () => {
    await notifyServerHealthTransition(
      { kind: "up", server },
      {
        api: {} as never,
        sendText: sendBotTextMock,
        resolvePrimaryChatId: () => -1003651303787,
      },
    );

    expect(sendBotTextMock).toHaveBeenCalledWith(
      expect.objectContaining({ options: {} }),
    );
  });

  it("skips delivery gracefully when no primary chat is resolved", async () => {
    await notifyServerHealthTransition(
      {
        kind: "down",
        server,
      },
      {
        api: {} as never,
        sendText: sendBotTextMock,
        resolvePrimaryChatId: () => null,
      },
    );

    expect(sendBotTextMock).not.toHaveBeenCalled();
  });
});
