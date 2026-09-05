import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  disableServerBySshAlias: vi.fn(),
  clearServerUnavailable: vi.fn(),
}));

vi.mock("../../../src/server/onboarding/registry-writer.js", () => ({
  disableServerBySshAlias: mocked.disableServerBySshAlias,
}));

vi.mock("../../../src/settings/manager.js", () => ({
  clearServerUnavailable: mocked.clearServerUnavailable,
}));

function createContext(match: string): Context {
  return {
    match,
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as Context;
}

describe("bot/commands/server-delete", () => {
  beforeEach(() => {
    mocked.disableServerBySshAlias.mockReset();
    mocked.clearServerUnavailable.mockReset();
    mocked.disableServerBySshAlias.mockResolvedValue({ id: "server-her", name: "Her" });
  });

  it("soft-disables the alias and clears its unavailable state", async () => {
    // Given: /server_del her.
    const ctx = createContext("her");
    const { serverDeleteCommand } = await import("../../../src/bot/commands/server-delete.js");

    // When: the command runs.
    await serverDeleteCommand(ctx as never);

    // Then: it updates the registry and clears transient state without SSH.
    expect(mocked.disableServerBySshAlias).toHaveBeenCalledWith(
      expect.objectContaining({ alias: "her" }),
    );
    expect(mocked.clearServerUnavailable).toHaveBeenCalledWith("server-her");
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("Her"));
  });

  it("does not mutate the registry for an omitted alias", async () => {
    // Given: /server_del without an argument.
    const ctx = createContext("");
    const { serverDeleteCommand } = await import("../../../src/bot/commands/server-delete.js");

    // When: the command runs.
    await serverDeleteCommand(ctx as never);

    // Then: it reports usage without mutation.
    expect(mocked.disableServerBySshAlias).not.toHaveBeenCalled();
  });
});
