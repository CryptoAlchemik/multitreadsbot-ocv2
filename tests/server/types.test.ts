import { describe, expect, it } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";

describe("server/types", () => {
  it("exports a runtime module and supports public API with stack management", async () => {
    await expect(import("../../src/server/types.js")).resolves.toBeDefined();

    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      stage: "staging",
      enabled: true,
      api: {
        url: "https://staging-opencode.example.com",
        username: "opencode",
        passwordEnv: "OPENCODE_STAGING_PASSWORD",
      },
      management: {
        mode: "stack",
        sshAlias: "staging-box",
        stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
      },
      policy: {
        requiresConfirmation: false,
      },
    };

    expect(server.management.mode).toBe("stack");
  });
});
