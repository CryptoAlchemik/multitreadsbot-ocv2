import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fsSync from "node:fs";
import {
  flushBookProgressState,
  getBook,
  initBookProgressState,
  resetBookProgressState,
  resumeRunningBooks,
  saveBook,
} from "../../src/book/progress.js";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { isBookFlowRunning } from "../../src/book/flow.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

vi.mock("../../src/book/flow.js", () => ({
  runBookFlow: vi.fn(),
  abortBookFlow: vi.fn(),
  isBookFlowRunning: vi.fn().mockReturnValue(false),
  reserveBookFlow: vi.fn().mockReturnValue(new AbortController()),
  releaseBookFlowReservation: vi.fn(),
  runReservedBookFlow: vi.fn().mockResolvedValue(undefined),
}));

import { releaseBookFlowReservation, reserveBookFlow, runBookFlow, runReservedBookFlow } from "../../src/book/flow.js";

let statePath = "";

function makeBook(
  finalAlbumPhase: "album_group_rejected" | "album_needs_operator_check" | "manual_album_retry_requested" = "album_group_rejected",
) {
  return {
    id: "retry-book",
    chatId: 100,
    threadId: 200,
    userId: 42,
    title: "Book",
    format: "txt" as const,
    sourcePath: "",
    voice: null,
    chapters: [{ index: 0, title: "Chapter 1", charCount: 40, status: "done" as const }],
    nextChapterIndex: 1,
    awaitingContinue: true,
    status: "paused" as const,
    autoContinue: false,
    finalAlbumPhase,
    finalAlbumSentGroups: [0],
    finalAlbumRejectedGroup: finalAlbumPhase === "album_needs_operator_check" ? undefined : 1,
    updatedAt: Date.now(),
  };
}

function makeContext(): Context {
  return {
    callbackQuery: { data: "book:retry-book:retry", message: { message_id: 1 } },
    from: { id: 42 },
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
    api: {},
  } as unknown as Context;
}

describe("final album retry durability", () => {
  const scratchDir = useIsolatedScratchDir();

  beforeEach(() => {
    statePath = `${scratchDir()}/book-final-retry-${process.pid}.json`;
    resetBookProgressState();
    vi.clearAllMocks();
    vi.mocked(reserveBookFlow).mockReturnValue(new AbortController());
    vi.mocked(releaseBookFlowReservation).mockReset();
    vi.mocked(runReservedBookFlow).mockResolvedValue(undefined);
    initBookProgressState(statePath);
    saveBook(makeBook());
    flushBookProgressState(true);
  });

  it("persists safe rejected-group recovery if publishing-phase persistence fails", async () => {
    const renameSync = fsSync.renameSync;
    const phases: string[] = [];
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(newPath) === statePath) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string }>;
        };
        const phase = persisted.books["retry-book"]?.finalAlbumPhase;
        if (phase) phases.push(phase);
        if (phase === "publishing_final_album") throw new Error("disk full");
      }
      return renameSync(oldPath, newPath);
    });

    await handleBookCallback(makeContext());

    const persisted = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as {
      books: Record<string, { finalAlbumPhase?: string; finalAlbumSentGroups?: number[] }>;
    };
    expect(phases).toEqual(["manual_album_retry_requested", "publishing_final_album", "album_group_rejected"]);
    expect(persisted.books["retry-book"]?.finalAlbumPhase).toBe("album_group_rejected");
    expect(persisted.books["retry-book"]?.finalAlbumSentGroups).toEqual([0]);
    expect(runBookFlow).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("offers no retry and never sends after both transition writes fail, including after restart", async () => {
    const renameSync = fsSync.renameSync;
    let transitionWrites = 0;
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(newPath) === statePath) {
        transitionWrites += 1;
        if (transitionWrites > 1) throw new Error("disk full");
      }
      return renameSync(oldPath, newPath);
    });
    const ctx = makeContext();
    await handleBookCallback(ctx);

    expect(runBookFlow).not.toHaveBeenCalled();
    expect(ctx.api.sendMessage).toBeUndefined();
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalledWith({ reply_markup: undefined });
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    const diskState = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as {
      books: Record<string, { finalAlbumPhase?: string }>;
    };
    expect(diskState.books["retry-book"]?.finalAlbumPhase).toBe("manual_album_retry_requested");

    vi.restoreAllMocks();
    resetBookProgressState();
    initBookProgressState(statePath);
    const sendMessage = vi.fn().mockResolvedValue(true);
    await resumeRunningBooks({ sendMessage });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[2]).toHaveProperty("reply_markup");
    expect(runBookFlow).not.toHaveBeenCalled();
    expect(getBook("retry-book")?.finalAlbumPhase).toBe("album_group_rejected");
  });

  it("persists manual intent then publishing phase before launching retry and preserves sent groups", async () => {
    const renameSync = fsSync.renameSync;
    const phases: string[] = [];
    vi.spyOn(fsSync, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(newPath) === statePath) {
        const persisted = JSON.parse(fsSync.readFileSync(String(oldPath), "utf8")) as {
          books: Record<string, { finalAlbumPhase?: string; finalAlbumSentGroups?: number[] }>;
        };
        const persistedBook = persisted.books["retry-book"];
        if (persistedBook?.finalAlbumPhase) phases.push(persistedBook.finalAlbumPhase);
        if (phases.length === 2) expect(persistedBook?.finalAlbumSentGroups).toEqual([0]);
      }
      return renameSync(oldPath, newPath);
    });

    await handleBookCallback(makeContext());

    expect(phases).toEqual(["manual_album_retry_requested", "publishing_final_album"]);
    expect(runReservedBookFlow).toHaveBeenCalledTimes(1);
    expect(runBookFlow).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("does not launch a second flow when the first retry finishes during callback handling", async () => {
    let reserved = false;
    vi.mocked(reserveBookFlow).mockImplementation(() => {
      if (reserved) return undefined;
      reserved = true;
      return new AbortController();
    });
    vi.mocked(releaseBookFlowReservation).mockImplementation(() => {
      reserved = false;
    });
    vi.mocked(runReservedBookFlow).mockImplementationOnce(async (_api, bookId, reservation) => {
      await Promise.resolve();
      releaseBookFlowReservation(bookId, reservation);
      reserved = false;
    });

    await handleBookCallback(makeContext());
    await Promise.resolve();
    await handleBookCallback(makeContext());

    expect(runReservedBookFlow).toHaveBeenCalledTimes(1);
    expect(runBookFlow).toHaveBeenCalledTimes(1);
  });

  it("migrates startup recovery to needs-operator-check without sending and without retry", async () => {
    saveBook(makeBook("manual_album_retry_requested"));
    flushBookProgressState(true);
    resetBookProgressState();
    initBookProgressState(statePath);
    const sendMessage = vi.fn().mockResolvedValue(true);

    await resumeRunningBooks({ sendMessage });

    const persisted = JSON.parse(fsSync.readFileSync(statePath, "utf8")) as {
      books: Record<string, { finalAlbumPhase?: string; status?: string; autoContinue?: boolean }>;
    };
    expect(persisted.books["retry-book"]).toMatchObject({
      finalAlbumPhase: "album_group_rejected",
      status: "paused",
      autoContinue: false,
    });
    expect(getBook("retry-book")?.finalAlbumPhase).toBe("album_group_rejected");
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(runBookFlow).not.toHaveBeenCalled();
  });

  it("refuses retry of a needs-operator-check group and never resends it", async () => {
    saveBook(makeBook("album_needs_operator_check"));
    flushBookProgressState(true);
    const ctx = makeContext();

    await handleBookCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
    expect(reserveBookFlow).not.toHaveBeenCalled();
    expect(runReservedBookFlow).not.toHaveBeenCalled();
    expect(getBook("retry-book")?.finalAlbumPhase).toBe("album_needs_operator_check");
  });
});
