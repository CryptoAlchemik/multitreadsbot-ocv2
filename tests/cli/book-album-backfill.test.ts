import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../../src/cli.js";

const BOT_HOME = "/root/.config/multitreadsbot-ocv2";

const mocks = vi.hoisted(() => ({
  backfill: vi.fn(),
  clearRejected: vi.fn(),
  botCtor: vi.fn(),
  book: { id: "book-1", chatId: -1001, threadId: 23, chapters: [] },
}));

vi.mock("../../src/book/telegram-audio-merge.js", () => ({
  backfillCompletedBookAlbums: mocks.backfill,
  clearRejectedBackfillGroup: mocks.clearRejected,
}));

vi.mock("../../src/book/progress.js", () => ({
  initBookProgressState: () => undefined,
  getBook: () => mocks.book,
}));

vi.mock("grammy", () => ({
  Bot: class {
    api = {};
    constructor(token: string) {
      mocks.botCtor(token);
    }
  },
}));

describe("cli book-album-backfill", () => {
  let savedHome: string | undefined;

  beforeEach(() => {
    savedHome = process.env.OPENCODE_TELEGRAM_HOME;
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    mocks.backfill.mockResolvedValue({ complete: true, chapterGroups: [] });
  });

  afterEach(() => {
    if (savedHome === undefined) delete process.env.OPENCODE_TELEGRAM_HOME;
    else process.env.OPENCODE_TELEGRAM_HOME = savedHome;
  });

  it("passes --group through so only that album group is sent", async () => {
    await runCli(["book-album-backfill", "book-1", "--group", "1", "--live"]);

    expect(mocks.backfill).toHaveBeenCalledWith(expect.anything(), mocks.book, { group: 1 });
  });

  it("clears a stale rejected group marker when --clear-rejected-group is given", async () => {
    await runCli(["book-album-backfill", "book-1", "--clear-rejected-group", "0"]);

    expect(mocks.clearRejected).toHaveBeenCalledWith(mocks.book, 0);
    expect(mocks.backfill).not.toHaveBeenCalled();
  });

  it("pins the bot's home directory when the shell does not set OPENCODE_TELEGRAM_HOME", async () => {
    delete process.env.OPENCODE_TELEGRAM_HOME;

    await runCli(["book-album-backfill", "book-1", "--live"]);

    expect(process.env.OPENCODE_TELEGRAM_HOME).toBe(BOT_HOME);
  });

  it("reads the bot token from the same .env the bot loads", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "bot-home-"));
    fs.writeFileSync(path.join(home, ".env"), "TELEGRAM_BOT_TOKEN=token-from-bot-home\n");
    process.env.OPENCODE_TELEGRAM_HOME = home;
    delete process.env.TELEGRAM_BOT_TOKEN;
    vi.resetModules();

    try {
      const { runCli: freshRunCli } = await import("../../src/cli.js");
      await freshRunCli(["book-album-backfill", "book-1", "--live"]);

      expect(mocks.botCtor).toHaveBeenCalledWith("token-from-bot-home");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
