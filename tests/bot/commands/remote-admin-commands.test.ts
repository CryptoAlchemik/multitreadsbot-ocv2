import { Context, type CommandContext } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale, t } from "../../../src/i18n/index.js";
import { interactionManager } from "../../../src/interaction/manager.js";
import { DEFAULT_STT_SETTINGS } from "../../../src/stt/model.js";
import { fakeServiceClient, statusResult, modelEntry } from "./whisper-model.fixtures.js";

const ADMIN_ID = 123456789;
const MEMBER_ID = 987654321;
const REMOTE_CHAT_ID = -100555;
const REMOTE_THREAD_ID = 42;
const ORIGIN_CHAT_ID = -100111;
const ORIGIN_SCOPE_KEY = `${ORIGIN_CHAT_ID}:1`;

const mocked = vi.hoisted(() => ({
  getTopicSessionBinding: vi.fn(),
  getCurrentProject: vi.fn(),
  getSttSettings: vi.fn(),
  getClientForScope: vi.fn(),
  createTranscribeTopic: vi.fn(),
}));

vi.mock("../../../src/settings/manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/settings/manager.js")>();
  return {
    ...actual,
    getTopicSessionBinding: mocked.getTopicSessionBinding,
    getCurrentProject: mocked.getCurrentProject,
    getSttSettings: mocked.getSttSettings,
  };
});

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScope,
}));

vi.mock("../../../src/transcribe/topic.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/transcribe/topic.js")>();
  return {
    ...actual,
    createTranscribeTopic: mocked.createTranscribeTopic,
    getTranscribeTopic: () => null,
  };
});

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { handleTranscribeCommand } from "../../../src/bot/commands/transcribe.js";
import { handleWhisperBookCommand } from "../../../src/bot/commands/whisper-book.js";
import { remoteSeCommand } from "../../../src/bot/commands/remote_se_wizard.js";
import { openWhisperModelMenu } from "../../../src/bot/commands/whisper-model.js";
import { createNewCommand } from "../../../src/bot/commands/new.js";

function createRemoteTopicCtx(fromId: number, text: string): CommandContext<Context> {
  const update = {
    update_id: 1,
    message: {
      message_id: 9,
      date: 0,
      text,
      from: { id: fromId, is_bot: false, first_name: "User" },
      chat: { id: REMOTE_CHAT_ID, type: "supergroup", title: "Remote", is_forum: true },
      message_thread_id: REMOTE_THREAD_ID,
      is_topic_message: true,
    },
  };
  const ctx = new Context(update as never, {} as never, undefined as never);
  ctx.reply = vi.fn().mockResolvedValue({ message_id: 1 }) as never;
  Object.assign(ctx, { match: "" });
  return ctx as unknown as CommandContext<Context>;
}

function replyTexts(ctx: CommandContext<Context>): string[] {
  return vi.mocked(ctx.reply).mock.calls.map((call) => String(call[0]));
}

function arrangeRemoteBinding(): void {
  mocked.getTopicSessionBinding.mockReturnValue({
    isRemote: true,
    originChatId: ORIGIN_CHAT_ID,
    originThreadId: 1,
  });
  mocked.getCurrentProject.mockReturnValue(undefined);
  mocked.getSttSettings.mockReturnValue(DEFAULT_STT_SETTINGS);
  mocked.getClientForScope.mockResolvedValue({ client: {}, serverId: "s1", server: {} });
}

describe("remote topic admin commands", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  describe("/whisper", () => {
    it("admin in a remote topic creates the transcription topic in the origin General", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(ADMIN_ID, "/whisper");

      await handleTranscribeCommand(ctx);

      expect(replyTexts(ctx)).not.toContain(t("transcribe.wrong_place"));
      expect(mocked.createTranscribeTopic).toHaveBeenCalledWith(ctx.api, ORIGIN_CHAT_ID);
    });

    it("member in a remote topic keeps the redirect", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(MEMBER_ID, "/whisper");

      await handleTranscribeCommand(ctx);

      expect(replyTexts(ctx)).toEqual([t("transcribe.wrong_place")]);
      expect(mocked.createTranscribeTopic).not.toHaveBeenCalled();
    });
  });

  describe("/whisper_book", () => {
    it("admin in a remote topic runs against the origin General scope", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(ADMIN_ID, "/whisper_book");

      await handleWhisperBookCommand(ctx);

      expect(mocked.getClientForScope).toHaveBeenCalledWith(ORIGIN_SCOPE_KEY);
      expect(replyTexts(ctx)).toEqual([t("book.project_not_selected")]);
    });

    it("member in a remote topic keeps the redirect", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(MEMBER_ID, "/whisper_book");

      await handleWhisperBookCommand(ctx);

      expect(replyTexts(ctx)).toEqual([t("book.wrong_place")]);
      expect(mocked.getClientForScope).not.toHaveBeenCalled();
    });
  });

  describe("/remote_se", () => {
    it("admin in a remote topic reads the origin General project", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(ADMIN_ID, "/remote_se");

      await remoteSeCommand(ctx);

      expect(mocked.getCurrentProject).toHaveBeenCalledWith(ORIGIN_SCOPE_KEY);
      expect(replyTexts(ctx)).toEqual([t("bot.project_not_selected")]);
    });

    it("member in a remote topic keeps the redirect", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(MEMBER_ID, "/remote_se");

      await remoteSeCommand(ctx);

      expect(replyTexts(ctx)).toEqual([t("remote_se.only_in_general")]);
    });
  });

  describe("/new", () => {
    it("admin in a remote topic runs against the origin General scope", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(ADMIN_ID, "/new");
      const command = createNewCommand({ ensureEventSubscription: vi.fn() });

      await command(ctx);

      expect(mocked.getClientForScope).toHaveBeenCalledWith(ORIGIN_SCOPE_KEY);
      expect(replyTexts(ctx)).toEqual([t("new.project_not_selected")]);
    });

    it("member in a remote topic keeps the redirect", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(MEMBER_ID, "/new");
      const command = createNewCommand({ ensureEventSubscription: vi.fn() });

      await command(ctx);

      expect(replyTexts(ctx)).toEqual([t("new.topic_only_in_general")]);
      expect(mocked.getClientForScope).not.toHaveBeenCalled();
    });
  });

  describe("/whisper_model", () => {
    it("admin in a remote topic opens the menu for the origin General scope", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(ADMIN_ID, "/whisper_model");
      const serviceClient = fakeServiceClient(
        statusResult([modelEntry("medium", true)], { downloadSupported: true }),
      );

      await openWhisperModelMenu(ctx, { serviceClient });

      expect(replyTexts(ctx)).not.toContain(t("stt.model.wrong_place"));
      expect(interactionManager.isActive(ORIGIN_SCOPE_KEY)).toBe(true);
    });

    it("member in a remote topic keeps the redirect", async () => {
      arrangeRemoteBinding();
      const ctx = createRemoteTopicCtx(MEMBER_ID, "/whisper_model");

      await openWhisperModelMenu(ctx, {});

      expect(replyTexts(ctx)).toEqual([t("stt.model.wrong_place")]);
    });
  });
});
