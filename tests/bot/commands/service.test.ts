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
  fetchStackServices: vi.fn(),
}));

vi.mock("../../../src/service/stack-services.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/service/stack-services.js")>()),
  fetchStackServices: mocked.fetchStackServices,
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
    mocked.fetchStackServices.mockReset();
    mocked.fetchStackServices.mockResolvedValue([]);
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

  it("resolves the display name shown in /status to the stack service id", async () => {
    mocked.fetchStackServices.mockResolvedValue([
      { id: "supervisor", name: "supervisor", enabled: true, running: true, healthy: null, version: null },
      { id: "opencode-v2", name: "OpenCode V2 (secondary)", enabled: true, running: true, healthy: true, version: "2.0.22" },
      { id: "ocv2-bot", name: "multitreadsbot-ocv2", enabled: true, running: true, healthy: null, version: "0.20.0" },
    ]);
    const { serviceCommand } = await import("../../../src/bot/commands/service.js");

    await serviceCommand(createContext("/service restart OpenCode V2 (secondary)") as never);
    await serviceCommand(createContext("/service stop multitreadsbot-ocv2") as never);

    expect(mocked.runService).toHaveBeenNthCalledWith(1, stagingServer, "restart", "opencode-v2");
    expect(mocked.runService).toHaveBeenNthCalledWith(2, stagingServer, "stop", "ocv2-bot");
  });

  it("rejects unknown services and lists the services from /status", async () => {
    mocked.fetchStackServices.mockResolvedValue([
      { id: "supervisor", name: "supervisor", enabled: true, running: true, healthy: null, version: null },
      { id: "opencode-v2", name: "OpenCode V2 (secondary)", enabled: true, running: true, healthy: true, version: null },
      { id: "agentmemory", name: "AgentMemory", enabled: true, running: true, healthy: true, version: null },
    ]);
    const ctx = createContext("/service restart cli-tg-bot");
    const { serviceCommand } = await import("../../../src/bot/commands/service.js");

    await serviceCommand(ctx as never);

    expect(mocked.runService).not.toHaveBeenCalled();
    const reply = vi.mocked(ctx.reply).mock.calls[0]?.[0] as string;
    expect(reply).toContain("cli-tg-bot");
    expect(reply).toContain("opencode-v2 (OpenCode V2 (secondary))");
    expect(reply).toContain("agentmemory (AgentMemory)");
    expect(reply).not.toContain("supervisor");
  });

  it("shows the live service list in usage", async () => {
    mocked.fetchStackServices.mockResolvedValue([
      { id: "ocv2-bot", name: "multitreadsbot-ocv2", enabled: true, running: true, healthy: null, version: null },
    ]);
    const ctx = createContext("/service");
    const { serviceCommand } = await import("../../../src/bot/commands/service.js");

    await serviceCommand(ctx as never);

    const reply = vi.mocked(ctx.reply).mock.calls[0]?.[0] as string;
    expect(reply).toContain("ocv2-bot (multitreadsbot-ocv2)");
    expect(reply).not.toContain("cli-tg-bot");
  });
});
