import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getTranscribeSettings: vi.fn(() => ({})),
  setTranscribeTopic: vi.fn(),
  keyboardInitialize: vi.fn(),
  keyboardGetKeyboard: vi.fn(() => ({ keyboard: true })),
  selectModel: vi.fn(),
  getStoredModel: vi.fn(() => ({ providerID: "p", modelID: "m" })),
}));

vi.mock("../../src/settings/manager.js", () => ({
  getTranscribeSettings: mocked.getTranscribeSettings,
  setTranscribeTopic: mocked.setTranscribeTopic,
}));

vi.mock("../../src/keyboard/manager.js", () => ({
  keyboardManager: {
    initialize: mocked.keyboardInitialize,
    getKeyboard: mocked.keyboardGetKeyboard,
  },
}));

vi.mock("../../src/model/manager.js", () => ({
  getStoredModel: mocked.getStoredModel,
  selectModel: mocked.selectModel,
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  buildTopicLink,
  createTranscribeTopic,
  getTranscribeTopic,
} from "../../src/transcribe/topic.js";

function createApi() {
  return {
    createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 555 }),
    sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
  };
}

describe("transcribe topic", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
    vi.clearAllMocks();
    mocked.getTranscribeSettings.mockReturnValue({});
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("creates the topic, persists it, and initializes the keyboard and model", async () => {
    const api = createApi();

    const topic = await createTranscribeTopic(api as never, -100123);

    expect(topic).toEqual({ chatId: -100123, threadId: 555 });
    expect(api.createForumTopic).toHaveBeenCalledWith(-100123, "📝 Transcriptions", {
      icon_color: 0x6fb9f0,
    });
    expect(mocked.setTranscribeTopic).toHaveBeenCalledWith(-100123, 555);
    expect(mocked.selectModel).toHaveBeenCalledOnce();
    expect(mocked.keyboardInitialize).toHaveBeenCalledWith(api, -100123, "-100123:555");
    expect(api.sendMessage).toHaveBeenCalledWith(
      -100123,
      expect.any(String),
      expect.objectContaining({ message_thread_id: 555, reply_markup: { keyboard: true } }),
    );
  });

  it("shares one creation between concurrent callers", async () => {
    const api = createApi();

    const [first, second] = await Promise.all([
      createTranscribeTopic(api as never, -100123),
      createTranscribeTopic(api as never, -100123),
    ]);

    expect(first).toEqual(second);
    expect(api.createForumTopic).toHaveBeenCalledOnce();
  });

  it("returns null when no topic is stored", () => {
    expect(getTranscribeTopic()).toBeNull();
  });

  it("returns the stored topic reference", () => {
    mocked.getTranscribeSettings.mockReturnValue({ chatId: -100123, threadId: 555 });

    expect(getTranscribeTopic()).toEqual({ chatId: -100123, threadId: 555 });
  });
});

describe("buildTopicLink", () => {
  it("builds a t.me/c link for a supergroup id by stripping the -100 prefix", () => {
    expect(buildTopicLink({ chatId: -1001234567890, threadId: 42 })).toBe(
      "https://t.me/c/1234567890/42",
    );
  });

  it("prefers the public username when available", () => {
    expect(buildTopicLink({ chatId: -1001234567890, threadId: 42, username: "mygroup" })).toBe(
      "https://t.me/mygroup/42",
    );
  });

  it("returns undefined for a basic group id without a username", () => {
    expect(buildTopicLink({ chatId: -123456, threadId: 42 })).toBeUndefined();
  });

  it("returns undefined for a positive private chat id without a username", () => {
    expect(buildTopicLink({ chatId: 123456, threadId: 42 })).toBeUndefined();
  });

  it("returns undefined for a malformed supergroup id", () => {
    expect(buildTopicLink({ chatId: -100, threadId: 42 })).toBeUndefined();
    expect(buildTopicLink({ chatId: Number.NaN, threadId: 42 })).toBeUndefined();
  });

  it("uses the thread id as the message id in the link", () => {
    expect(buildTopicLink({ chatId: -1001, threadId: 9999 })).toBe("https://t.me/c/1/9999");
  });
});
