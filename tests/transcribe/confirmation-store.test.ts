import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LargeMediaConfirmationStore } from "../../src/transcribe/confirmation-store.js";
import { MAX_CONFIRMED_MCP_MEDIA_BYTES } from "../../src/transcribe/mcp-media.js";

describe("LargeMediaConfirmationStore", () => {
  let directory = "";

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = "";
  });

  it("claims a matching pending token once and rejects replay", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({
      chatId: -1001,
      threadId: 7,
      messageId: 12,
      fileId: "private-file-id",
      filename: "recording.mp3",
      declaredSizeBytes: 700,
      now: 1000,
    });

    store.bindPromptMessage(record.token, 99);
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1001)).toBe("claimed");
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1002)).toBe("already-claimed-or-terminal");
    store.close();
  });

  it("does not claim a token from a different message scope", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({
      chatId: -1001,
      threadId: 7,
      messageId: 12,
      fileId: "private-file-id",
      filename: "recording.mp3",
      declaredSizeBytes: 700,
      now: 1000,
    });

    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 13 }, 1001)).toBe("scope-mismatch");
    expect(store.get(record.token)?.state).toBe("pending");
    store.close();
  });

  it("retains an expired token as a terminal tombstone", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({ chatId: -1001, threadId: 7, messageId: 12, fileId: "private-file-id", filename: "recording.mp3", declaredSizeBytes: 700, now: 1000 });
    store.bindPromptMessage(record.token, 99);
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 901_000)).toBe("expired");
    expect(store.get(record.token)?.state).toBe("expired");
    store.close();
  });

  it("persists claimed terminal outcome when the worker completes", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const path = join(directory, "confirmations.sqlite");
    const store = new LargeMediaConfirmationStore(path);
    const record = store.createPending({ chatId: -1001, threadId: 7, messageId: 12, fileId: "private-file-id", filename: "recording.mp3", declaredSizeBytes: 700, now: 1000 });
    store.bindPromptMessage(record.token, 99);
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1001)).toBe("claimed");
    store.markTerminal(record.token, "completed", 1002);
    store.close();
    const reopened = new LargeMediaConfirmationStore(path);
    expect(reopened.get(record.token)?.state).toBe("completed");
    reopened.close();
  });

  it("keeps a failed prompt token terminal for duplicate button delivery", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({ chatId: -1001, threadId: 7, messageId: 12, fileId: "private-file-id", filename: "recording.mp3", declaredSizeBytes: 700, now: 1000 });
    store.bindPromptMessage(record.token, 99);
    store.rejectIfPending(record.token, 1001);
    expect(store.get(record.token)?.state).toBe("failed");
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1002)).toBe("already-claimed-or-terminal");
    store.close();
  });

  it("allows a matching participant without binding to the creator identity", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    const record = store.createPending({ chatId: -1001, threadId: 7, messageId: 12, fileId: "private-file-id", filename: "recording.mp3", declaredSizeBytes: 700, now: 1000 });
    store.bindPromptMessage(record.token, 99);
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1001)).toBe("claimed");
    store.close();
  });

  it("expires at the fifteen-minute boundary and persists claims after reopen", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const path = join(directory, "confirmations.sqlite");
    const store = new LargeMediaConfirmationStore(path);
    const expired = store.createPending({
      chatId: -1001,
      threadId: 7,
      messageId: 12,
      fileId: "private-file-id",
      filename: "recording.mp3",
      declaredSizeBytes: 700,
      now: 1000,
    });
    const claimed = store.createPending({
      chatId: -1001,
      threadId: 7,
      messageId: 14,
      fileId: "private-file-id-2",
      filename: "second.mp3",
      declaredSizeBytes: 701,
      now: 1000,
    });
    store.bindPromptMessage(expired.token, 99);
    store.bindPromptMessage(claimed.token, 100);
    expect(store.claim(expired.token, { chatId: -1001, threadId: 7, messageId: 99 }, 901_000)).toBe("expired");
    expect(store.claim(claimed.token, { chatId: -1001, threadId: 7, messageId: 100 }, 1001)).toBe("claimed");
    store.close();

    const reopened = new LargeMediaConfirmationStore(path);
    expect(reopened.get(claimed.token)?.state).toBe("claimed");
    expect(reopened.claim(claimed.token, { chatId: -1001, threadId: 7, messageId: 100 }, 1002)).toBe("already-claimed-or-terminal");
    reopened.close();
  });

  it("fails a claimed token closed after restart so callbacks cannot enqueue it again", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-restart-"));
    const path = join(directory, "confirmations.sqlite");
    const store = new LargeMediaConfirmationStore(path);
    const record = store.createPending({ chatId: -1001, threadId: 7, messageId: 12, fileId: "file", filename: "video.mp4", declaredSizeBytes: 700, now: 1000 });
    store.bindPromptMessage(record.token, 99);
    expect(store.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1001)).toBe("claimed");
    store.close();

    const reopened = new LargeMediaConfirmationStore(path);
    reopened.failInterruptedClaims(1002);
    expect(reopened.get(record.token)?.state).toBe("failed");
    expect(reopened.get(record.token)?.promptMessageId).toBe(99);
    expect(reopened.claim(record.token, { chatId: -1001, threadId: 7, messageId: 99 }, 1002)).toBe("already-claimed-or-terminal");
    reopened.close();
  });

  it("caps every requested confirmation at one GiB", async () => {
    expect(MAX_CONFIRMED_MCP_MEDIA_BYTES).toBe(1024 * 1024 * 1024);
  });

  it("does not evict a pending token when retention capacity is reached", async () => {
    directory = await mkdtemp(join(tmpdir(), "media-confirmation-"));
    const store = new LargeMediaConfirmationStore(join(directory, "confirmations.sqlite"));
    for (let index = 0; index < 500; index += 1) {
      store.createPending({ chatId: -1001, threadId: 7, messageId: index, fileId: `file-${index}`, filename: "large.mp3", declaredSizeBytes: 700, now: 1000 });
    }
    expect(() => store.createPending({ chatId: -1001, threadId: 7, messageId: 501, fileId: "last", filename: "large.mp3", declaredSizeBytes: 700, now: 1000 })).toThrow("Too many large media confirmations");
    store.close();
  }, 60_000);
});
