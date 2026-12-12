import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli.js";

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  mark: vi.fn(),
  book: { id: "book-1", chatId: -1001, threadId: 23, chapters: [] },
}));

vi.mock("../../src/book/telegram-audio-merge.js", () => ({
  backfillCompletedBookAlbums: vi.fn(),
  clearRejectedBackfillGroup: vi.fn(),
  resolveFinalAlbumGroup: mocks.resolve,
  markFinalAlbumGroupsDelivered: mocks.mark,
}));

vi.mock("../../src/book/progress.js", () => ({
  initBookProgressState: () => undefined,
  getBook: () => mocks.book,
}));

describe("cli book-album-resolve", () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    mocks.resolve.mockResolvedValue({ bookId: "book-1", group: 2, outcome: "sent", written: true });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("prints the plan and writes nothing without --confirm", async () => {
    const exitCode = await runCli(["book-album-resolve", "book-1", "--group", "2", "--outcome", "sent"]);

    expect(exitCode).toBe(0);
    expect(mocks.resolve).toHaveBeenCalledWith(mocks.book, { group: 2, outcome: "sent", confirm: false });
  });

  it("records the group outcome when --confirm is given", async () => {
    const exitCode = await runCli(["book-album-resolve", "book-1", "--group", "2", "--outcome", "sent", "--confirm"]);

    expect(exitCode).toBe(0);
    expect(mocks.resolve).toHaveBeenCalledWith(mocks.book, { group: 2, outcome: "sent", confirm: true });
  });

  it("book-mark-delivered prints the plan without --confirm", async () => {
    mocks.mark.mockReturnValue({ written: false, complete: true, groups: [] });
    const exitCode = await runCli(["book-mark-delivered", "book-1", "--groups", "0,1"]);

    expect(exitCode).toBe(0);
    expect(mocks.mark).toHaveBeenCalledWith(mocks.book, { groups: [0, 1], confirm: false });
    expect(vi.mocked(process.stdout.write).mock.calls.map(([text]) => String(text)).join("")).toContain('"mode":"plan"');
  });
});
