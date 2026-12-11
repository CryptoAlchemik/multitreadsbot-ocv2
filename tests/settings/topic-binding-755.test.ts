import fs from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../../src/bot/scope.js";
import { getSettingsFilePath, getTopicSessionBinding, loadSettings } from "../../src/settings/manager.js";

const CHAT_ID = -1003920337238;
const THREAD_ID = 755;
const SCOPE_KEY = createScopeKeyFromParams({
  chatId: CHAT_ID,
  threadId: THREAD_ID,
  context: SCOPE_CONTEXT.GROUP_TOPIC,
});

describe("topic 755 binding survives settings sanitize", () => {
  it("keeps a valid binding with its session when settings are loaded", async () => {
    const settings = {
      settingsVersion: 2,
      global: {},
      groups: {
        [String(CHAT_ID)]: {
          topics: {
            [String(THREAD_ID)]: {
              binding: {
                scopeKey: SCOPE_KEY,
                chatId: CHAT_ID,
                threadId: THREAD_ID,
                serverId: "default",
                sessionId: "ses_e7e977083ffeNsepCvcveSqfwb",
                projectId: "biohacking-v2",
                projectWorktree: "/var/opt/biohacking.biz-v2",
                status: "active",
                createdAt: 1,
                updatedAt: 1,
              },
              session: { id: "ses_e7e977083ffeNsepCvcveSqfwb", title: "t", directory: "/var/opt/biohacking.biz-v2" },
            },
          },
        },
      },
    };
    await fs.writeFile(getSettingsFilePath(), JSON.stringify(settings), "utf8");

    await loadSettings();

    expect(getTopicSessionBinding(`${CHAT_ID}:${THREAD_ID}`)?.sessionId).toBe("ses_e7e977083ffeNsepCvcveSqfwb");
  });
});
