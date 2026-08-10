import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSettingsForTests } from "../../../src/settings/manager.js";
import { setCurrentServerId } from "../../../src/server/scope.js";
import {
  __resetServerConfirmationsForTests,
  handleServerConfirmationCallback,
} from "../../../src/bot/handlers/server-confirmation.js";

const mocked = vi.hoisted(() => ({
  getDefaultServer: vi.fn(),
  hasServer: vi.fn(),
  getServer: vi.fn(),
  run: vi.fn(),
  processStart: vi.fn(),
  processStop: vi.fn(),
  processRestart: vi.fn(),
  processGetPID: vi.fn(),
}));

vi.mock("../../../src/server/registry.js", () => ({
  loadServerRegistry: vi.fn(async () => ({
    getDefaultServer: mocked.getDefaultServer,
    hasServer: mocked.hasServer,
    getServer: mocked.getServer,
  })),
}));

vi.mock("../../../src/server/management.js", () => ({
  serverManagementManager: { run: mocked.run },
}));

vi.mock("../../../src/process/manager.js", () => ({
  processManager: {
    start: mocked.processStart,
    stop: mocked.processStop,
    restart: mocked.processRestart,
    getPID: mocked.processGetPID,
  },
}));

const stagingServer = {
  id: "staging",
  name: "Staging",
  enabled: true,
  api: { url: "https://staging.example.com" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
};

function createContext(): Context {
  return {
    chat: { id: -100, type: "supergroup" },
    from: { id: 42, is_bot: false, first_name: "Tester" },
    message: { text: "/start_oc" },
    reply: vi.fn(async () => ({ message_id: 123 })),
    api: { editMessageText: vi.fn() },
  } as unknown as Context;
}

function createServeContext(command: string): Context {
  return { ...createContext(), message: { text: `${command} serve` } } as unknown as Context;
}

describe("opencode lifecycle commands", () => {
  beforeEach(() => {
    __resetSettingsForTests();
    mocked.getDefaultServer.mockReset();
    mocked.hasServer.mockReset();
    mocked.getServer.mockReset();
    mocked.run.mockReset();
    mocked.getDefaultServer.mockReturnValue(stagingServer);
    mocked.hasServer.mockImplementation((id: string) => id === "staging" || id === "prod");
    mocked.getServer.mockReturnValue(stagingServer);
    mocked.run.mockResolvedValue({ success: true, stdout: "ok", stderr: "" });
    mocked.processStart.mockResolvedValue({ success: true });
    mocked.processStop.mockResolvedValue({ success: true });
    mocked.processRestart.mockResolvedValue({ success: true });
    mocked.processGetPID.mockReturnValue(1234);
    __resetServerConfirmationsForTests();
    setCurrentServerId("staging", "chat:-100");
  });

  it("starts the selected server through stack management", async () => {
    const ctx = createContext();
    const { opencodeStartCommand } = await import("../../../src/bot/commands/opencode-start.js");

    await opencodeStartCommand(ctx);

    expect(mocked.getServer).toHaveBeenCalledWith("staging");
    expect(mocked.run).toHaveBeenCalledWith(stagingServer, "start");
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Starting OpenCode Server"));
  });

  it("starts only direct opencode serve when serve argument is provided", async () => {
    const ctx = createServeContext("/start_oc");
    const { opencodeStartCommand } = await import("../../../src/bot/commands/opencode-start.js");

    await opencodeStartCommand(ctx);

    expect(mocked.processStart).toHaveBeenCalledTimes(1);
    expect(mocked.run).not.toHaveBeenCalled();
  });

  it("stops the selected server through stack management", async () => {
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");

    await opencodeStopCommand(ctx);

    expect(mocked.getServer).toHaveBeenCalledWith("staging");
    expect(mocked.run).toHaveBeenCalledWith(stagingServer, "stop");
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Stopping OpenCode Server"));
  });

  it("stops only direct opencode serve when serve argument is provided", async () => {
    const ctx = createServeContext("/stop_oc");
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");

    await opencodeStopCommand(ctx);

    expect(mocked.processStop).toHaveBeenCalledTimes(1);
    expect(mocked.run).not.toHaveBeenCalled();
  });

  it("restarts only direct opencode serve when serve argument is provided", async () => {
    const ctx = createServeContext("/restart_oc");
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    await opencodeRestartCommand(ctx);

    expect(mocked.processRestart).toHaveBeenCalledTimes(1);
    expect(mocked.run).not.toHaveBeenCalled();
  });

  it("defers a production stop until the user confirms it", async () => {
    // Given the selected server is production.
    mocked.getServer.mockReturnValue({ ...stagingServer, id: "prod", stage: "prod" });
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");

    // When the stop command is requested.
    await opencodeStopCommand(ctx);

    // Then it presents a confirmation and makes no management call.
    expect(mocked.run).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("stops the originally selected production server once after confirmation", async () => {
    // Given a pending confirmation for production and a subsequently changed selection.
    const productionServer = { ...stagingServer, id: "prod", stage: "prod" };
    mocked.getServer.mockReturnValue(productionServer);
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");
    await opencodeStopCommand(ctx);
    setCurrentServerId("staging", "chat:-100");
    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:confirm", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When the original confirmation is approved twice.
    await handleServerConfirmationCallback(callbackContext);
    await handleServerConfirmationCallback(callbackContext);

    // Then exactly one stop targets the server selected when confirmation opened.
    expect(mocked.run).toHaveBeenCalledTimes(1);
    expect(mocked.run).toHaveBeenCalledWith(productionServer, "stop");
  });

  it("defers a production restart until the user confirms it", async () => {
    // Given the selected server is production.
    mocked.getServer.mockReturnValue({ ...stagingServer, id: "prod", stage: "prod" });
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );

    // When restart is requested.
    await opencodeRestartCommand(ctx);

    // Then it waits for confirmation without running management.
    expect(mocked.run).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );
  });

  it("restarts the originally selected production server once after confirmation", async () => {
    // Given a pending production restart and a subsequently changed selection.
    const productionServer = { ...stagingServer, id: "prod", stage: "prod" };
    mocked.getServer.mockReturnValue(productionServer);
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeRestartCommand } = await import(
      "../../../src/bot/commands/opencode-restart.js"
    );
    await opencodeRestartCommand(ctx);
    setCurrentServerId("staging", "chat:-100");
    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:confirm", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When the original confirmation is approved.
    await handleServerConfirmationCallback(callbackContext);

    // Then the restart targets the server selected before confirmation.
    expect(mocked.run).toHaveBeenCalledWith(productionServer, "restart");
  });

  it("does not run a production stop when confirmation is cancelled", async () => {
    // Given a production stop awaiting confirmation.
    mocked.getServer.mockReturnValue({ ...stagingServer, id: "prod", stage: "prod" });
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");
    await opencodeStopCommand(ctx);
    const callbackContext = {
      ...ctx,
      callbackQuery: { data: "server-confirm:cancel", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      deleteMessage: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When confirmation is cancelled.
    await handleServerConfirmationCallback(callbackContext);

    // Then no management operation is performed.
    expect(mocked.run).not.toHaveBeenCalled();
  });

  it("does not let another user approve a production stop", async () => {
    // Given a production stop confirmation created by the authorized user.
    mocked.getServer.mockReturnValue({ ...stagingServer, id: "prod", stage: "prod" });
    setCurrentServerId("prod", "chat:-100");
    const ctx = createContext();
    const { opencodeStopCommand } = await import("../../../src/bot/commands/opencode-stop.js");
    await opencodeStopCommand(ctx);
    const callbackContext = {
      ...ctx,
      from: { id: 7, is_bot: false, first_name: "Other user" },
      callbackQuery: { data: "server-confirm:confirm", message: { message_id: 123 } },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    // When a different user attempts to approve the action.
    await handleServerConfirmationCallback(callbackContext);

    // Then the requested operation remains pending and does not execute.
    expect(mocked.run).not.toHaveBeenCalled();
  });
});
