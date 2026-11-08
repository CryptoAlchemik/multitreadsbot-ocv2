import type { CommandContext, Context, InlineKeyboard } from "grammy";
import { vi } from "vitest";
import type { SttApplyAdapter } from "../../../src/stt/apply.js";
import type { DownloadTiming } from "../../../src/bot/commands/whisper-model-download.js";
import type { SttModelId } from "../../../src/stt/model.js";
import type {
  SttModelState,
  SttServiceClient,
  SttServiceResult,
  SttServiceStatus,
} from "../../../src/stt/service-client.js";

export const SCOPE_KEY = "scope-general";
export const USER_ID = 7;
export const MENU_MESSAGE_ID = 10;

export function createCommandCtx(): CommandContext<Context> {
  return {
    chat: { id: -100123, type: "supergroup", is_forum: true },
    from: { id: USER_ID },
    api: {},
    reply: vi.fn().mockResolvedValue({ message_id: MENU_MESSAGE_ID }),
  } as unknown as CommandContext<Context>;
}

export function createCallbackCtx(data: string, fromId = USER_ID): Context {
  return {
    chat: { id: -100123, type: "supergroup", is_forum: true },
    from: { id: fromId },
    callbackQuery: { data, message: { message_id: MENU_MESSAGE_ID } },
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    editMessageText: vi.fn().mockResolvedValue(true),
    api: { editMessageText: vi.fn().mockResolvedValue(true) },
  } as unknown as Context;
}

export function createTextCtx(text: string, fromId = USER_ID): Context {
  return {
    chat: { id: -100123, type: "supergroup", is_forum: true },
    from: { id: fromId },
    message: { text },
    reply: vi.fn().mockResolvedValue({ message_id: 11 }),
    api: { editMessageText: vi.fn().mockResolvedValue(true) },
  } as unknown as Context;
}

export function callbackDataOf(keyboard: InlineKeyboard): string[] {
  return keyboard.inline_keyboard
    .flat()
    .flatMap((button) => ("callback_data" in button ? [button.callback_data] : []));
}

export function unavailableAdapter(): SttApplyAdapter {
  return { apply: vi.fn().mockResolvedValue({ ok: false, reason: "not approved" }) };
}

export function modelEntry(
  id: SttModelId,
  installed: boolean | null,
  overrides: Partial<SttModelState> = {},
): SttModelState {
  return { id, installed, downloading: false, downloadError: null, ...overrides };
}

export function statusResult(
  models: SttModelState[],
  options: { downloadSupported?: boolean; prewarmSupported?: boolean | null } = {},
): SttServiceResult<SttServiceStatus> {
  return {
    ok: true,
    value: {
      models,
      downloadSupported: options.downloadSupported ?? false,
      prewarmSupported: options.prewarmSupported ?? null,
    },
  };
}

export type MockedServiceClient = SttServiceClient & {
  status: ReturnType<typeof vi.fn>;
  download: ReturnType<typeof vi.fn>;
};

export function fakeServiceClient(
  status: SttServiceResult<SttServiceStatus>,
  download: SttServiceResult<void> = { ok: true, value: undefined },
): MockedServiceClient {
  return {
    status: vi.fn().mockResolvedValue(status),
    download: vi.fn().mockResolvedValue(download),
    apply: vi.fn().mockResolvedValue({ ok: false, reason: "apply_unavailable" }),
  };
}

export function readyServiceClient(): SttServiceClient & { download: ReturnType<typeof vi.fn> } {
  return fakeServiceClient(statusResult([modelEntry("small", true), modelEntry("medium", true)]));
}

export const MEDIUM_NOT_INSTALLED_WITH_DOWNLOAD: SttServiceResult<SttServiceStatus> = statusResult(
  [modelEntry("small", true), modelEntry("medium", false)],
  { downloadSupported: true },
);

export const DOWNLOADING = statusResult([modelEntry("medium", false, { downloading: true })], {
  downloadSupported: true,
});
export const INSTALLED = statusResult([modelEntry("medium", true)], { downloadSupported: true });
export const FAILED = statusResult([modelEntry("medium", false, { downloadError: "disk full" })], {
  downloadSupported: true,
});

export function instantTiming(): DownloadTiming {
  return { sleep: async () => {} };
}

export function neverEndingTiming(): DownloadTiming {
  return { sleep: () => new Promise<void>(() => {}) };
}
