import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/cli/args.js";

describe("cli/args", () => {
  it("uses start command by default", () => {
    const parsed = parseCliArgs([]);

    expect(parsed).toEqual({
      command: "start",
      daemon: false,
      mode: undefined,
      showHelp: false,
    });
  });

  it("parses explicit start command and installed mode", () => {
    const parsed = parseCliArgs(["start", "--mode", "installed"]);

    expect(parsed).toEqual({
      command: "start",
      daemon: false,
      mode: "installed",
      showHelp: false,
    });
  });

  it("parses explicit sources mode", () => {
    const parsed = parseCliArgs(["start", "--mode", "sources"]);

    expect(parsed).toEqual({
      command: "start",
      daemon: false,
      mode: "sources",
      showHelp: false,
    });
  });

  it("rejects unknown mode as invalid", () => {
    const parsed = parseCliArgs(["start", "--mode=invalid"]);

    expect(parsed.command).toBe("start");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toContain("Invalid mode value");
  });

  it("shows help for unknown command", () => {
    const parsed = parseCliArgs(["deploy"]);

    expect(parsed.command).toBe("start");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toContain("Unknown command");
  });

  it("parses book album backfill with dry-run as the default", () => {
    expect(parseCliArgs(["book-album-backfill", "dbd376b4"])).toMatchObject({
      command: "book-album-backfill",
      bookId: "dbd376b4",
      live: false,
      showHelp: false,
    });
  });

  it("requires an explicit live flag to send backfill albums", () => {
    expect(parseCliArgs(["book-album-backfill", "dbd376b4", "--live"])).toMatchObject({
      command: "book-album-backfill",
      bookId: "dbd376b4",
      live: true,
      showHelp: false,
    });
  });

  it("parses a single album group for backfill", () => {
    expect(parseCliArgs(["book-album-backfill", "dbd376b4", "--group", "2", "--live"])).toMatchObject({
      command: "book-album-backfill",
      bookId: "dbd376b4",
      group: 2,
      live: true,
      showHelp: false,
    });
  });

  it("rejects a backfill group that is not a non-negative integer", () => {
    expect(parseCliArgs(["book-album-backfill", "dbd376b4", "--group", "x"])).toMatchObject({
      command: "book-album-backfill",
      showHelp: true,
      error: "Usage: book-album-backfill <book-id> [--live] [--group <index>]",
    });
  });

  it("parses book-mark-delivered with a group list and confirm", () => {
    expect(parseCliArgs(["book-mark-delivered", "dbd376b4", "--groups", "0,1,6", "--confirm"])).toMatchObject({
      command: "book-mark-delivered",
      bookId: "dbd376b4",
      groups: [0, 1, 6],
      confirm: true,
      showHelp: false,
    });
    expect(parseCliArgs(["book-mark-delivered", "dbd376b4", "--groups", "0,x"])).toMatchObject({
      showHelp: true,
      error: "Usage: book-mark-delivered <book-id> --groups <list> [--confirm]",
    });
  });

  it("parses book-album-resolve with group, outcome and confirm", () => {
    expect(parseCliArgs(["book-album-resolve", "dbd376b4", "--group", "2", "--outcome", "sent", "--confirm"])).toMatchObject({
      command: "book-album-resolve",
      showHelp: false,
      bookId: "dbd376b4",
      group: 2,
      outcome: "sent",
      confirm: true,
    });
  });

  it("parses book-album-resolve without confirm as a plan-only request", () => {
    expect(parseCliArgs(["book-album-resolve", "dbd376b4", "--group", "0", "--outcome", "not-sent"])).toMatchObject({
      command: "book-album-resolve",
      showHelp: false,
      group: 0,
      outcome: "not-sent",
      confirm: false,
    });
  });

  it("rejects book-album-resolve with a missing or unknown outcome", () => {
    expect(parseCliArgs(["book-album-resolve", "dbd376b4", "--group", "2"])).toMatchObject({
      command: "book-album-resolve",
      showHelp: true,
      error: "Usage: book-album-resolve <book-id> --group <index> --outcome sent|not-sent [--confirm]",
    });
    expect(parseCliArgs(["book-album-resolve", "dbd376b4", "--group", "2", "--outcome", "maybe"])).toMatchObject({
      command: "book-album-resolve",
      showHelp: true,
    });
  });

  it("shows help for invalid mode", () => {
    const parsed = parseCliArgs(["start", "--mode", "qa"]);

    expect(parsed.command).toBe("start");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toContain("Invalid mode value");
  });

  it("allows --mode for config command", () => {
    const parsed = parseCliArgs(["config", "--mode", "sources"]);

    expect(parsed).toEqual({
      command: "config",
      daemon: false,
      mode: "sources",
      showHelp: false,
    });
  });

  it("rejects --mode for commands other than start/config", () => {
    const parsed = parseCliArgs(["status", "--mode", "sources"]);

    expect(parsed.command).toBe("status");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toContain("supported only for the start and config commands");
  });

  it("shows help when requested", () => {
    const parsed = parseCliArgs(["--help"]);

    expect(parsed).toEqual({
      command: "start",
      daemon: false,
      mode: undefined,
      showHelp: true,
    });
  });

  it("parses daemon flag for start", () => {
    const parsed = parseCliArgs(["start", "--daemon"]);

    expect(parsed).toEqual({
      command: "start",
      daemon: true,
      mode: undefined,
      showHelp: false,
    });
  });

  it("rejects daemon flag for status", () => {
    const parsed = parseCliArgs(["status", "--daemon"]);

    expect(parsed.command).toBe("status");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toContain("supported only for the start command");
  });

  it("parses server add with SSH key path", () => {
    const parsed = parseCliArgs(["server", "add", "203.0.113.10", "--key", "/root/.ssh/k"]);

    expect(parsed).toMatchObject({
      command: "server",
      serverAction: "add",
      serverIp: "203.0.113.10",
      serverKeyPath: "/root/.ssh/k",
      daemon: false,
      showHelp: false,
    });
  });

  it("parses server add optional id name and dry-run", () => {
    const parsed = parseCliArgs([
      "server",
      "add",
      "203.0.113.10",
      "--key",
      "/root/.ssh/k",
      "--id",
      "prod-eu-1",
      "--name",
      "Prod EU 1",
      "--dry-run",
    ]);

    expect(parsed).toMatchObject({
      command: "server",
      serverAction: "add",
      serverIp: "203.0.113.10",
      serverKeyPath: "/root/.ssh/k",
      serverId: "prod-eu-1",
      serverName: "Prod EU 1",
      dryRun: true,
      showHelp: false,
    });
  });

  it("parses server add remote bot mode and token env", () => {
    const parsed = parseCliArgs([
      "server",
      "add",
      "203.0.113.10",
      "--key",
      "/root/.ssh/k",
      "--remote-bot",
      "new-token",
      "--remote-bot-token-env",
      "NEW_REMOTE_BOT_TOKEN",
    ]);

    expect(parsed).toMatchObject({
      command: "server",
      serverAction: "add",
      remoteBotMode: "new-token",
      remoteBotTokenEnv: "NEW_REMOTE_BOT_TOKEN",
      showHelp: false,
    });
  });

  it("rejects invalid remote bot mode", () => {
    const parsed = parseCliArgs([
      "server",
      "add",
      "203.0.113.10",
      "--key",
      "/root/.ssh/k",
      "--remote-bot",
      "bad",
    ]);

    expect(parsed.command).toBe("server");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toBe("Invalid --remote-bot value. Expected disable|keep|new-token");
  });

  it("rejects server add without SSH key path when IP is provided", () => {
    const parsed = parseCliArgs(["server", "add", "203.0.113.10"]);

    expect(parsed.command).toBe("server");
    expect(parsed.showHelp).toBe(true);
    expect(parsed.error).toBe("Option --key is required for server add when not using an alias");
  });
});
