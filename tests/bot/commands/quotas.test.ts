import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandContext, Context } from "grammy";
import { COMMAND_DEFINITIONS } from "../../../src/bot/commands/definitions.js";
import { handleQuotasCallback, handleQuotasCommand } from "../../../src/bot/commands/quotas.js";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";
import { BOT_COMMAND } from "../../../src/bot/commands/constants.js";

const mocked = vi.hoisted(() => ({
  readUsageMock: vi.fn(),
  loadCliproxySectionMock: vi.fn(),
  loadProviderQuotasMock: vi.fn(),
  quotasConfig: {
    opencodeDbPath: "/nonexistent/opencode.db",
    cliproxyManagementUrl: "http://cliproxy.test:8317",
    cliproxyManagementKey: "",
  },
}));

vi.mock("../../../src/quotas/usage.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/quotas/usage.js")>();
  return { ...actual, readUsage: mocked.readUsageMock };
});

vi.mock("../../../src/quotas/cliproxy.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/quotas/cliproxy.js")>();
  return { ...actual, loadCliproxySection: mocked.loadCliproxySectionMock };
});

vi.mock("../../../src/quotas/provider-quotas.js", () => ({
  loadProviderQuotas: mocked.loadProviderQuotasMock,
}));

vi.mock("../../../src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/config.js")>();
  return {
    ...actual,
    config: {
      ...actual.config,
      quotas: mocked.quotasConfig,
    },
  };
});

function emptyReport() {
  return {
    since: 0,
    until: 0,
    rows: [],
    totals: {
      messages: 0,
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      quotaErrors: 0,
      total: 0,
    },
    byModel: [],
    byProject: [],
    quotaHits: [],
  };
}

function makeCommandCtx(match: string): CommandContext<Context> {
  return {
    match,
    reply: vi.fn().mockResolvedValue(true),
  } as unknown as CommandContext<Context>;
}

function makeCallbackCtx(data: string): Context {
  return {
    callbackQuery: { data },
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
    reply: vi.fn().mockResolvedValue(true),
  } as unknown as Context;
}

describe("quotas command", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    mocked.readUsageMock.mockReturnValue(emptyReport());
    mocked.quotasConfig.cliproxyManagementKey = "";
    mocked.loadCliproxySectionMock.mockResolvedValue({ status: "disabled" });
    mocked.loadProviderQuotasMock.mockResolvedValue({
      status: "disabled",
      providers: [],
      fetchedAt: 0,
    });
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("is registered in the command definitions", () => {
    expect(COMMAND_DEFINITIONS.map((c) => c.command)).toContain(BOT_COMMAND.QUOTAS);
  });

  it("loads provider quotas with the same client as the CLIProxy section", async () => {
    mocked.quotasConfig.cliproxyManagementKey = "management-key";

    await handleQuotasCommand(makeCommandCtx("24h"));

    expect(mocked.loadProviderQuotasMock).toHaveBeenCalledTimes(1);
    const cliproxyClient = mocked.loadCliproxySectionMock.mock.calls[0]?.[0];
    const providerClient = mocked.loadProviderQuotasMock.mock.calls[0]?.[0];
    expect(cliproxyClient).toBeDefined();
    expect(providerClient).toBe(cliproxyClient);
  });

  it("passes a null client to provider quotas when CLIProxy is not configured", async () => {
    await handleQuotasCommand(makeCommandCtx("24h"));

    expect(mocked.loadProviderQuotasMock).toHaveBeenCalledWith(null);
  });

  it("replies with the 24h report and window buttons by default", async () => {
    const ctx = makeCommandCtx("");

    await handleQuotasCommand(ctx);

    expect(mocked.readUsageMock).toHaveBeenCalledTimes(1);
    const [, sinceMs] = mocked.readUsageMock.mock.calls[0] as [string, number];
    expect(Date.now() - sinceMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
    const [html, options] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      {
        parse_mode: string;
        reply_markup: { inline_keyboard: Array<Array<{ callback_data: string }>> };
      },
    ];
    expect(html).toContain("window 24h");
    expect(options.parse_mode).toBe("HTML");
    const callbacks = options.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    expect(callbacks).toEqual(["quotas:1h", "quotas:24h", "quotas:7d", "quotas:refresh:24h"]);
  });

  it("rejects an invalid window without touching the DB", async () => {
    const ctx = makeCommandCtx("bogus");

    await handleQuotasCommand(ctx);

    expect(mocked.readUsageMock).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("/quotas"));
  });

  it("shows a friendly error instead of a stack trace when the DB read fails", async () => {
    mocked.readUsageMock.mockImplementation(() => {
      throw new Error("SQLITE_CANTOPEN: unable to open database file");
    });
    const ctx = makeCommandCtx("7d");

    await handleQuotasCommand(ctx);

    const [message] = (ctx.reply as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(message).not.toContain("SQLITE_CANTOPEN");
    expect(message).toContain("Could not build the quota report");
  });
});

describe("quotas callback", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    mocked.readUsageMock.mockReturnValue(emptyReport());
    mocked.loadCliproxySectionMock.mockResolvedValue({ status: "disabled" });
    mocked.loadProviderQuotasMock.mockResolvedValue({
      status: "disabled",
      providers: [],
      fetchedAt: 0,
    });
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("ignores callbacks that are not quotas callbacks", async () => {
    const ctx = makeCallbackCtx("devops:check");

    expect(await handleQuotasCallback(ctx)).toBe(false);
    expect(mocked.readUsageMock).not.toHaveBeenCalled();
  });

  it("edits the message in place for a window button", async () => {
    const ctx = makeCallbackCtx("quotas:7d");

    expect(await handleQuotasCallback(ctx)).toBe(true);

    expect(ctx.editMessageText).toHaveBeenCalledWith(
      expect.stringContaining("window 7d"),
      expect.anything(),
    );
  });

  it("keeps the active window on refresh", async () => {
    const ctx = makeCallbackCtx("quotas:refresh:1h");

    await handleQuotasCallback(ctx);

    expect(ctx.editMessageText).toHaveBeenCalledWith(
      expect.stringContaining("window 1h"),
      expect.anything(),
    );
  });

  it("treats 'message is not modified' as a no-op", async () => {
    const ctx = makeCallbackCtx("quotas:refresh:24h");
    (ctx.editMessageText as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("400: Bad Request: message is not modified"),
    );

    expect(await handleQuotasCallback(ctx)).toBe(true);
    expect(ctx.reply).not.toHaveBeenCalled();
  });
});
