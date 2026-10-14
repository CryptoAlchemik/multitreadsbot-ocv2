import { describe, expect, it, vi } from "vitest";
import {
  validateRemoteSePermissions,
  type RemoteSePermissionsValidationResult,
} from "../../../src/bot/commands/remote_se_permissions.js";

type Chat = {
  readonly type: "private" | "group" | "supergroup";
  readonly is_forum?: boolean;
};

type Membership =
  | { readonly status: "member" }
  | {
      readonly status: "administrator";
      readonly can_manage_topics?: boolean;
      readonly is_anonymous?: boolean;
    }
  | { readonly status: "creator"; readonly is_anonymous?: boolean };

type RemoteSeTestApi = {
  readonly getChat: (chatId: number) => Promise<Chat>;
  readonly getMe: () => Promise<{ readonly id: number }>;
  readonly getChatMember: (chatId: number, userId: number) => Promise<Membership>;
};

function createApi(overrides: Partial<RemoteSeTestApi>): RemoteSeTestApi {
  const getChat: RemoteSeTestApi["getChat"] = vi.fn(
    async (_chatId: number): Promise<Chat> => ({
      type: "supergroup",
      is_forum: true,
    }),
  );
  const getMe: RemoteSeTestApi["getMe"] = vi.fn(
    async (): Promise<{ readonly id: number }> => ({ id: 99 }),
  );
  const getChatMember: RemoteSeTestApi["getChatMember"] = vi.fn(
    async (_chatId: number, _userId: number): Promise<Membership> => ({
      status: "member",
    }),
  );
  return {
    getChat: overrides.getChat ?? getChat,
    getMe: overrides.getMe ?? getMe,
    getChatMember: overrides.getChatMember ?? getChatMember,
  };
}

describe("validateRemoteSePermissions", () => {
  it("returns inaccessible when chat lookup fails", async () => {
    const api = createApi({
      getChat: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    const result = await validateRemoteSePermissions(api, 123);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({ kind: "inaccessible" });
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("returns chat_not_found when Telegram reports an unknown chat", async () => {
    const api = createApi({
      getChat: vi.fn(async () => {
        throw new Error("Call to 'getChat' failed! (400: Bad Request: chat not found)");
      }),
    });

    const result = await validateRemoteSePermissions(api, 3920337238);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({ kind: "chat_not_found" });
  });

  it("returns not_forum for a non-forum chat", async () => {
    const api = createApi({
      getChat: vi.fn(async (): Promise<Chat> => ({ type: "supergroup" })),
    });

    const result = await validateRemoteSePermissions(api, 123);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({ kind: "not_forum" });
  });

  it("returns missing_manage_topics for an administrator without topic rights", async () => {
    const api = createApi({
      getChatMember: vi.fn(async (): Promise<Membership> => ({
        status: "administrator",
        can_manage_topics: false,
      })),
    });

    const result = await validateRemoteSePermissions(api, 123);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({
      kind: "missing_manage_topics",
    });
  });

  it("returns valid for an anonymous administrator with topic rights", async () => {
    const api = createApi({
      getChatMember: vi.fn(async (): Promise<Membership> => ({
        status: "administrator",
        can_manage_topics: true,
        is_anonymous: true,
      })),
    });

    const result = await validateRemoteSePermissions(api, 123);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({ kind: "valid" });
  });

  it("returns not_anonymous for an administrator that is visible", async () => {
    const api = createApi({
      getChatMember: vi.fn(async (): Promise<Membership> => ({
        status: "administrator",
        can_manage_topics: true,
        is_anonymous: false,
      })),
    });

    const result = await validateRemoteSePermissions(api, 123);

    expect(result).toEqual<RemoteSePermissionsValidationResult>({ kind: "not_anonymous" });
  });

  it("checks anonymity for the chat creator too", async () => {
    const anonymous = createApi({
      getChatMember: vi.fn(async (): Promise<Membership> => ({
        status: "creator",
        is_anonymous: true,
      })),
    });
    const visible = createApi({
      getChatMember: vi.fn(async (): Promise<Membership> => ({ status: "creator" })),
    });

    expect(await validateRemoteSePermissions(anonymous, 123)).toEqual({ kind: "valid" });
    expect(await validateRemoteSePermissions(visible, 123)).toEqual({ kind: "not_anonymous" });
  });
});
