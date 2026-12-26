import { describe, expect, it, vi } from "vitest";
import type { Context, NextFunction } from "grammy";
import { unknownCommandMiddleware } from "../../../src/bot/middleware/unknown-command.js";
import { t } from "../../../src/i18n/index.js";

function createTextContext(text: string): Context {
  return {
    message: { text } as Context["message"],
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("unknownCommandMiddleware", () => {
  it("replies for unknown slash command in idle flow", async () => {
    const ctx = createTextContext("/foobar");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      t("bot.unknown_command", {
        command: "/foobar",
      }),
    );
  });

  it.each([
    "/kit_deploy",
    "/kit_onboard restart",
    "/kit_eval",
    "/kit_improve",
    "/kit_deploy@MyBot",
  ])("answers %s with the generic unknown-command reply and never calls next", async (text) => {
    const ctx = createTextContext(text);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      t("bot.unknown_command", { command: text.trim().split(/\s+/)[0] }),
    );
  });

  it.each(["/kit_status", "/kit_quality estimate"])("passes through %s", async (text) => {
    const ctx = createTextContext(text);
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("passes through known command", async () => {
    const ctx = createTextContext("/status");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("passes through known command with bot mention", async () => {
    const ctx = createTextContext("/help@MyBot");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it("passes through non-command text", async () => {
    const ctx = createTextContext("hello there");
    const next: NextFunction = vi.fn().mockResolvedValue(undefined);

    await unknownCommandMiddleware(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });
});
