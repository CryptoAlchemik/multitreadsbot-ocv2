import type { Context } from "grammy";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LargeMediaConfirmationStore } from "../../src/transcribe/confirmation-store.js";
import { handleLargeMediaConfirmation } from "../../src/transcribe/handler.js";
import { ConfirmedLargeMediaUnsupportedError } from "../../src/transcribe/mcp-media.js";
import { t } from "../../src/i18n/index.js";
import { logger } from "../../src/utils/logger.js";

describe("large media confirmation callback", () => {
  it("updates an interrupted confirmation prompt after restart instead of leaving its button active", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-restart-prompt-"));
    const path = join(directory, "confirm.sqlite");
    const initial = new LargeMediaConfirmationStore(path);
    const record = initial.createPending({ chatId: -10099, threadId: 54, messageId: 71, fileId: "file", filename: "audio.mp3", declaredSizeBytes: 700, now: Date.now() });
    initial.bindPromptMessage(record.token, 88);
    expect(initial.claim(record.token, { chatId: -10099, threadId: 54, messageId: 88 }, Date.now())).toBe("claimed");
    initial.close();
    const store = new LargeMediaConfirmationStore(path);
    store.failInterruptedClaims(Date.now());
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } } },
      answerCallbackQuery: vi.fn(), editMessageReplyMarkup: vi.fn().mockResolvedValue(true), editMessageText: vi.fn().mockResolvedValue(true),
    } as unknown as Context;
    try {
      await expect(handleLargeMediaConfirmation(context, { confirmationStore: store })).resolves.toBe(true);
      expect(context.editMessageReplyMarkup).toHaveBeenCalledWith({ reply_markup: undefined });
      expect(context.editMessageText).toHaveBeenCalledWith(t("transcribe.large_interrupted"));
      expect(context.answerCallbackQuery).toHaveBeenCalledOnce();
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails closed with the unsupported message when a confirmed job meets a synchronous-only server", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-sync-only-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({ chatId: -10099, threadId: 54, messageId: 71, fileId: "file-reference", filename: "audio.mp3", declaredSizeBytes: 600, now: Date.now() });
    store.bindPromptMessage(record.token, 88);
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } } },
      chat: { id: -10099, type: "supergroup" },
      answerCallbackQuery: vi.fn(),
      editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
      reply: vi.fn().mockResolvedValue({ message_id: 72 }),
      api: { editMessageText: vi.fn().mockResolvedValue(true), deleteMessage: vi.fn().mockResolvedValue(true) },
    } as unknown as Context;
    const transcribe = vi.fn();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    try {
      await expect(handleLargeMediaConfirmation(context, {
        confirmationStore: store,
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        discoverMediaAdapter: async () => ({ kind: "sync" as const }),
        downloadLargeMedia: async () => {
          throw new ConfirmedLargeMediaUnsupportedError();
        },
        transcribeAudio: transcribe,
      })).resolves.toBe(true);
      expect(transcribe).not.toHaveBeenCalled();
      expect(store.get(record.token)?.state).toBe("failed");
      expect(context.api.editMessageText).toHaveBeenCalledWith(-10099, expect.any(Number), expect.stringContaining(t("transcribe.large_unsupported")));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("confirmed_large_media_unsupported"));
    } finally {
      warn.mockRestore();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("claims once for any participant in the bound topic and does not enqueue twice", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-callback-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({
      chatId: -10099,
      threadId: 54,
      messageId: 71,
      fileId: "file-reference",
      filename: "audio.mp3",
      declaredSizeBytes: 600,
      now: Date.now(),
    });
    store.bindPromptMessage(record.token, 88);
    const mediaPath = join(directory, "audio.mp3");
    await writeFile(mediaPath, "audio fixture");
    const callTool = vi.fn(async (request: { readonly name: string; readonly arguments: Record<string, unknown> }) => ({
      content: [{
        type: "text" as const,
        text: JSON.stringify(request.name === "media_download_start"
          ? { job_id: "job-1", state: "complete" }
          : { state: "complete", path: "/unused" }),
      }],
    }));
    const makeContext = (): Context => ({
      callbackQuery: {
        data: `tl:${record.token}`,
        message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } },
      },
      chat: { id: -10099, type: "supergroup" },
      answerCallbackQuery: vi.fn(),
        editMessageReplyMarkup: vi.fn().mockResolvedValue(true),
        reply: vi.fn().mockResolvedValue({ message_id: 72 }),
        replyWithDocument: vi.fn().mockResolvedValue({ message_id: 73 }),
        api: {
          editMessageText: vi.fn().mockResolvedValue(true),
          deleteMessage: vi.fn().mockResolvedValue(true),
        },
    } as unknown as Context);
    const first = makeContext();
    const second = makeContext();
    try {
      await expect(handleLargeMediaConfirmation(first, {
        confirmationStore: store,
        isSttConfigured: () => true,
        supportsLargeMedia: async () => true,
        mcpCallTool: callTool as never,
        discoverMediaAdapter: async () => ({ kind: "legacy" as const }),
        downloadLargeMedia: async (call, entity, messageId, consume, options) => {
          await call({ name: "media_download_start", arguments: { entity, message_id: messageId, confirmed_large_media: options.confirmedLargeMedia } });
          return consume(mediaPath);
        },
        extractAudio: async (_source, destination) => writeFile(destination, "audio"),
        readLargeMedia: async () => Buffer.from("fixture"),
        probeAudioDuration: async () => 10,
        transcribeAudio: vi.fn().mockResolvedValue({ text: "transcript" }),
      })).resolves.toBe(true);
      await expect(handleLargeMediaConfirmation(second, { confirmationStore: store })).resolves.toBe(true);
      expect(callTool).toHaveBeenCalledTimes(1);
      expect(callTool.mock.calls[0]?.[0].arguments.confirmed_large_media).toBe(true);
      expect(store.get(record.token)?.state).toBe("completed");
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not claim a callback bound to a different topic", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-callback-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({
      chatId: -10099,
      threadId: 54,
      messageId: 71,
      fileId: "file-reference",
      filename: "audio.mp3",
      declaredSizeBytes: 600,
      now: Date.now(),
    });
    store.bindPromptMessage(record.token, 88);
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 55, chat: { id: -10099, type: "supergroup" } } },
      chat: { id: -10099, type: "supergroup" },
      answerCallbackQuery: vi.fn(),
    } as unknown as Context;
    try {
      await expect(handleLargeMediaConfirmation(context, { confirmationStore: store })).resolves.toBe(true);
      expect(store.get(record.token)?.state).toBe("pending");
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails a claimed confirmation closed when capability discovery fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-unavailable-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({ chatId: -10099, threadId: 54, messageId: 71, fileId: "file", filename: "audio.mp3", declaredSizeBytes: 600, now: Date.now() });
    store.bindPromptMessage(record.token, 88);
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } } },
      answerCallbackQuery: vi.fn(),
    } as unknown as Context;
    try {
      await expect(handleLargeMediaConfirmation(context, {
        confirmationStore: store,
        isSttConfigured: () => true,
        supportsLargeMedia: async () => { throw new Error("discovery unavailable"); },
      })).resolves.toBe(true);
      expect(store.get(record.token)?.state).toBe("failed");
      expect(context.answerCallbackQuery).toHaveBeenCalledOnce();
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("releases capacity and acknowledges if persisting a failed confirmation fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-store-failure-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({ chatId: -10099, threadId: 54, messageId: 71, fileId: "file", filename: "audio.mp3", declaredSizeBytes: 600, now: Date.now() });
    store.bindPromptMessage(record.token, 88);
    const markTerminal = vi.spyOn(store, "markTerminal").mockImplementation(() => { throw new Error("disk full"); });
    const release = vi.fn();
    const answerCallbackQuery = vi.fn();
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } } },
      answerCallbackQuery,
    } as unknown as Context;
    try {
      await expect(handleLargeMediaConfirmation(context, {
        confirmationStore: store,
        isSttConfigured: () => false,
        largeMediaConcurrency: { acquire: () => release },
      })).resolves.toBe(true);
      expect(release).toHaveBeenCalledOnce();
      expect(answerCallbackQuery).toHaveBeenCalledOnce();
      expect(markTerminal).toHaveBeenCalledWith(record.token, "failed", expect.any(Number));
    } finally {
      markTerminal.mockRestore();
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns duplicate confirmation before busy admission without claiming or enqueueing again", async () => {
    const directory = await mkdtemp(join(tmpdir(), "large-confirm-callback-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirm.sqlite"));
    const record = store.createPending({ chatId: -10099, threadId: 54, messageId: 71, fileId: "f", filename: "a.mp3", declaredSizeBytes: 600, now: Date.now() });
    store.bindPromptMessage(record.token, 88);
    const context = {
      callbackQuery: { data: `tl:${record.token}`, message: { message_id: 88, message_thread_id: 54, chat: { id: -10099, type: "supergroup" } } },
      answerCallbackQuery: vi.fn(),
    } as unknown as Context;
    expect(store.claim(record.token, { chatId: -10099, threadId: 54, messageId: 88 }, Date.now())).toBe("claimed");
    try {
      await expect(handleLargeMediaConfirmation(context, {
        confirmationStore: store,
        isSttConfigured: () => true,
        largeMediaConcurrency: { acquire: () => undefined },
      })).resolves.toBe(true);
      expect(store.get(record.token)?.state).toBe("claimed");
      expect(context.answerCallbackQuery).toHaveBeenCalledWith({ text: expect.any(String) });
    } finally {
      store.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
