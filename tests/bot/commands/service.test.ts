import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetServerConfirmationsForTests,
  handleServerConfirmationCallback,
} from "../../../src/bot/handlers/server-confirmation.js";

const mocked = vi.hoisted(() => ({
  getCurrentServerId: vi.fn(),
  resolveCurrentServerId: vi.fn(),
  getServer: vi.fn(),
  runService: vi.fn(),
  editBotText: vi.fn(),
}));

vi.mock("../../../src/server/scope.js", () => ({
  getCurrentServerId: mocked.getCurrentServerId,
  resolveCurrentServerId: mocked.resolveCurrentServerId,
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({ getServer: mocked.getServer })),
}));

vi.mock("../../../src/server/management.js", () => ({
  serverManagementManager: { runService: mocked.runService },
}));

vi.mock("../../../src/bot/utils/telegram-text.js", () => ({
  editBotText: mocked.editBotText,
}));

const stagingServer = {
  id: "staging",
  name: "Staging",
  stage: "staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
};

function createContext(text: string): Context {
  return {
    chat: { id: -100, type: "supergroup" },
    from: { id: 42, is_bot: false, first_name: "Tester" },
    message: { text, message_thread_id: 1 },
    reply: vi.fn(async () => ({ message_id: 123 })),
    api: { editMessageText: vi.fn() },
  } as unknown as Context;
}

describe("bot/commands/service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.getCurrentServerId.mockReset();
    mocked.resolveCurrentServerId.mockReset();
    mocked.getServer.mockReset();
    mocked.runService.mockReset();
    mocked.editBotText.mockReset();
    mocked.getCurrentServerId.mockReturnValue("staging");
    mocked.resolveCurrentServerId.mockResolvedValue("staging");
    mocked.getServer.mockReturnValue(stagingServer);
    mocked.runService.mockResolvedValue({ success: true, stdout: "ok", stderr: "" });
    __resetServerConfirmationsForTests();
  });

  it("restarts a service on the selected server", async () => {
    const ctx = createContext("/service restart agentmemory");
    const { serviceCommand } = await import("../../../src/bot/commands/service.js");

    await serviceCommand(ctx as never);

    expect(mocked.resolveCurrentServerId).toHaveBeenCalledWith("-100:1", expect.any(Object));
    expect(mocked.getServer).toHaveBeenCalledWith("staging");
    expect(mocked.runService).toHaveBeenCalledWith(stagingServer, "restart", "agentmemory");
  });

  it("defers a production service restart until confirmation", async () => {
    const productionServer = { ...stagingServer, id: "prod", name: "Production", stage: "prod" };
    mocked.getCurrentServerId.mockReturnValue("prod");
    mocked.resolveCurrentServerId.mockResolvedValue("prod");
    mocked.getServer.mockReturnValue(productionServer);
    const ctx = createContext("/service restart opencode-rewind");
    const { serviceCommand } = await import("../../../src/bot/commands/service.js");

    await serviceCommand(ctx as never);

    expect(mocked.runService).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:confirm", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    await handleServerConfirmationCallback(callbackContext);

    expect(mocked.runService).toHaveBeenCalledWith(
      productionServer,
      "restart",
      "opencode-rewind",
    );
  });
});
