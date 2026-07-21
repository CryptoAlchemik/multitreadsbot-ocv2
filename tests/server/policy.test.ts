import { describe, expect, it } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";
import { requiresServerConfirmation } from "../../src/server/policy.js";

function createServer(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    id: "server-1",
    name: "Server 1",
    enabled: true,
    api: { url: "https://server.example.test" },
    management: { mode: "external" },
    ...overrides,
  };
}

describe("requiresServerConfirmation", () => {
  it("requires confirmation for default protected actions on prod", () => {
    // Given a production server with no policy overrides.
    const server = createServer({ stage: "prod" });

    // When each default action is evaluated.
    const promptRequiresConfirmation = requiresServerConfirmation(server, "prompt");
    const stopRequiresConfirmation = requiresServerConfirmation(server, "stop");
    const restartRequiresConfirmation = requiresServerConfirmation(server, "restart");

    // Then all default protected actions require confirmation.
    expect(promptRequiresConfirmation).toBe(true);
    expect(stopRequiresConfirmation).toBe(true);
    expect(restartRequiresConfirmation).toBe(true);
  });

  it("does not let requiresConfirmation false disable production defaults", () => {
    // Given a production server that explicitly disables confirmation.
    const server = createServer({
      stage: "prod",
      policy: { requiresConfirmation: false },
    });

    // When a default protected action is evaluated.
    const requiresConfirmation = requiresServerConfirmation(server, "stop");

    // Then production protection remains enabled.
    expect(requiresConfirmation).toBe(true);
  });

  it("lets requiresConfirmation false disable non-production defaults", () => {
    // Given a staging server that explicitly disables confirmation.
    const server = createServer({
      stage: "staging",
      policy: { requiresConfirmation: false },
    });

    // When a default protected action is evaluated.
    const requiresConfirmation = requiresServerConfirmation(server, "prompt");

    // Then confirmation is not required.
    expect(requiresConfirmation).toBe(false);
  });

  it("lets requiresConfirmation false disable an explicit non-production action set", () => {
    // Given a non-production server that disables confirmation while declaring protected actions.
    const server = createServer({
      stage: "staging",
      policy: { requiresConfirmation: false, protectedActions: ["restart"] },
    });

    // When a configured action is evaluated.
    const requiresConfirmation = requiresServerConfirmation(server, "restart");

    // Then the explicit disablement takes precedence outside production.
    expect(requiresConfirmation).toBe(false);
  });

  it("uses protectedActions as the explicit action policy", () => {
    // Given a staging server with a policy that narrows the protected actions.
    const server = createServer({
      stage: "staging",
      policy: { protectedActions: ["restart", "commands"] },
    });

    // When configured and unconfigured actions are evaluated.
    const restartRequiresConfirmation = requiresServerConfirmation(server, "restart");
    const commandsRequireConfirmation = requiresServerConfirmation(server, "commands");
    const promptRequiresConfirmation = requiresServerConfirmation(server, "prompt");

    // Then only explicitly protected actions require confirmation.
    expect(restartRequiresConfirmation).toBe(true);
    expect(commandsRequireConfirmation).toBe(true);
    expect(promptRequiresConfirmation).toBe(false);
  });

  it("uses the default action list when requiresConfirmation is true", () => {
    // Given a non-production server with confirmation enabled.
    const server = createServer({
      stage: "dev",
      policy: { requiresConfirmation: true },
    });

    // When default and non-default actions are evaluated.
    const stopRequiresConfirmation = requiresServerConfirmation(server, "stop");
    const startRequiresConfirmation = requiresServerConfirmation(server, "start");

    // Then the default action list is protected without expanding it.
    expect(stopRequiresConfirmation).toBe(true);
    expect(startRequiresConfirmation).toBe(false);
  });
});
