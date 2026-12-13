import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Update } from "grammy/types";

const mocked = vi.hoisted(() => ({
  lastEvent: undefined as undefined | Record<string, unknown>,
  binding: undefined as undefined | Record<string, unknown>,
  processUserPrompt: vi.fn(),
  handleVoice: vi.fn(),
  handleDocument: vi.fn(),
  sent: [] as unknown[],
  restoreOutcome: "unknown" as "restored" | "lost" | "unknown",
  queueUnavailablePrompt: vi.fn(async () => true),
}));

vi.mock("../../src/topic/reconcile-startup.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/reconcile-startup.js")>();
  return { ...actual, restoreLostTopicBinding: vi.fn(async () => mocked.restoreOutcome) };
});

vi.mock("../../src/bot/handlers/offline-queue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/offline-queue.js")>();
  return { ...actual, queueUnavailablePrompt: mocked.queueUnavailablePrompt };
});

vi.mock("../../src/settings/topic-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/settings/topic-ledger.js")>();
  return { ...actual, getTopicLedgerLastEvent: vi.fn(() => mocked.lastEvent) };
});

vi.mock("../../src/topic/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/topic/manager.js")>();
  return { ...actual, getTopicBindingByScopeKey: vi.fn(() => mocked.binding) };
});

vi.mock("../../src/bot/handlers/prompt.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/prompt.js")>();
  return { ...actual, processUserPrompt: mocked.processUserPrompt };
});

vi.mock("../../src/bot/handlers/voice.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/voice.js")>();
  return { ...actual, handleVoiceMessage: mocked.handleVoice };
});

vi.mock("../../src/bot/handlers/document.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/bot/handlers/document.js")>();
  return { ...actual, handleDocumentMessage: mocked.handleDocument };
});
vi.mock("../../src/bot/middleware/auth.js", () => ({
  authMiddleware: vi.fn(async (_ctx, next) => await next()),
}));

const TEST_USER_ID = 777;

function update(kind: "text" | "voice" | "audio" | "photo" | "document" | "video"): Update {
  const base = {
    message_id: 10,
    date: 1,
    chat: { id: -100222, type: "supergroup" as const, title: "Forum", is_forum: true },
    from: { id: TEST_USER_ID, is_bot: false, first_name: "Owner" },
    message_thread_id: 42,
    is_topic_message: true,
  };
  const media = {
    text: { text: "run tests" },
    voice: { voice: { file_id: "v", file_unique_id: "v", duration: 1 } },
    audio: { audio: { file_id: "a", file_unique_id: "a", duration: 1 } },
    photo: { photo: [{ file_id: "p", file_unique_id: "p", width: 1, height: 1 }] },
    document: { document: { file_id: "d", file_unique_id: "d", file_name: "c.mp3" } },
    video: { video: { file_id: "x", file_unique_id: "x", width: 1, height: 1, duration: 1 } },
  } as const;
  return { update_id: 1, message: { ...base, ...media[kind] } } as Update;
}

async function run(kind: Parameters<typeof update>[0]) {
  const { createBot } = await import("../../src/bot/index.js");
  const bot = createBot();
  bot.botInfo = { id: 999, is_bot: true, first_name: "B", username: "b", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false } as never;
  mocked.sent = [];
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === "sendMessage") {
      mocked.sent.push(payload);
    }
    return { ok: true, result: true } as never;
  });
  await bot.handleUpdate(update(kind));
}

const KINDS = ["text", "voice", "audio", "photo", "document", "video"] as const;

describe("ledger gate: four branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.binding = undefined;
    mocked.lastEvent = undefined;
    mocked.sent = [];
  });

  for (const kind of KINDS) {
    it(`no ledger entry: ${kind} is silent (no sendMessage, no handler)`, async () => {
      mocked.lastEvent = undefined;
      await run(kind);
      expect(mocked.sent).toHaveLength(0);
      expect(mocked.processUserPrompt).not.toHaveBeenCalled();
      expect(mocked.handleVoice).not.toHaveBeenCalled();
      expect(mocked.handleDocument).not.toHaveBeenCalled();
    });

    it(`intentional unbound(end_command): ${kind} gets the topic.unbound reply`, async () => {
      mocked.lastEvent = { event: "unbound", reason: "end_command", chatId: -100222, threadId: 42 };
      await run(kind);
      expect(mocked.sent).toHaveLength(1);
      expect(JSON.stringify(mocked.sent[0])).not.toContain("moved");
    });

    it(`rebound_away: ${kind} gets the topic.moved_away reply with the destination`, async () => {
      mocked.lastEvent = {
        event: "unbound",
        reason: "rebound_away",
        chatId: -100222,
        threadId: 42,
        movedToChatId: -100333,
        movedToThreadId: 9,
      };
      await run(kind);
      expect(mocked.sent).toHaveLength(1);
      expect(JSON.stringify(mocked.sent[0])).toContain("9");
    });
  }
});

describe("ledger gate: offline queue matrix (AC-13)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.binding = undefined;
    mocked.sent = [];
    mocked.restoreOutcome = "unknown";
    mocked.lastEvent = undefined;
  });

  it("lost thread + unknown liveness: the text goes to the offline queue with the ledger server", async () => {
    mocked.lastEvent = { event: "bound", chatId: -100222, threadId: 42, serverId: "remote-1", sessionId: "s" };
    await run("text");
    expect(mocked.queueUnavailablePrompt).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ chatId: -100222, threadId: 42, messageId: 10, text: "run tests", serverId: "remote-1", hasFiles: false, userId: TEST_USER_ID }),
    );
    expect(mocked.processUserPrompt).not.toHaveBeenCalled();
  });

  for (const kind of ["voice", "photo", "document"] as const) {
    it(`lost thread + unknown liveness: ${kind} is refused as media, not queued`, async () => {
      mocked.lastEvent = { event: "bound", chatId: -100222, threadId: 42, sessionId: "s" };
      await run(kind);
      expect(mocked.queueUnavailablePrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ hasFiles: true, serverId: "default" }),
      );
      expect(mocked.handleVoice).not.toHaveBeenCalled();
      expect(mocked.handleDocument).not.toHaveBeenCalled();
    });
  }

  it("lost thread + lost liveness: topic.unbound as before, no queue", async () => {
    mocked.restoreOutcome = "lost";
    mocked.lastEvent = { event: "bound", chatId: -100222, threadId: 42, sessionId: "s" };
    await run("text");
    expect(mocked.queueUnavailablePrompt).not.toHaveBeenCalled();
    expect(mocked.sent).toHaveLength(1);
  });

  for (const lastEvent of [undefined, { event: "unbound", reason: "end_command", chatId: -100222, threadId: 42 }]) {
    it(`no queue for ${lastEvent ? "unbound" : "no ledger entry"}`, async () => {
      mocked.lastEvent = lastEvent;
      await run("text");
      expect(mocked.queueUnavailablePrompt).not.toHaveBeenCalled();
    });
  }
});
