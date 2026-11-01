import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOAL_MARKER_CLOSE,
  GOAL_MARKER_OPEN,
  ORCHESTRATION_INSTRUCTION_KEY,
  __resetOrchestrationCacheForTests,
  extractGoalObjective,
  buildOrchestrationPermissions,
  buildOrchestratorPrompt,
  formatSubagentModelReference,
  stripOrchestrationPermissions,
  syncSessionOrchestration,
} from "../../src/orchestration/manager.js";
import type { OpenCodeClientV2 } from "../../src/opencode/client.js";
import type { OrchestrationSettings } from "../../src/settings/manager.js";

function createClient(permissions: unknown[] = [], entries: Array<{ key: string }> = []) {
  const client = {
    session: {
      get: vi.fn(async () => ({ id: "ses_1", permissions })),
      update: vi.fn(async () => ({})),
      instructions: {
        entry: {
          put: vi.fn(async () => ({})),
          remove: vi.fn(async () => ({})),
          list: vi.fn(async () => entries),
        },
      },
    },
  };
  return { client, typed: client as unknown as OpenCodeClientV2 };
}

const userRule = { action: "read", resource: "/secret/*", effect: "deny" as const };

describe("orchestration/manager", () => {
  beforeEach(() => {
    __resetOrchestrationCacheForTests();
  });

  it("formats subagent model references with optional variant", () => {
    expect(formatSubagentModelReference({ providerID: "openai", modelID: "gpt-5" })).toBe(
      "openai/gpt-5",
    );
    expect(
      formatSubagentModelReference({ providerID: "openai", modelID: "gpt-5", variant: "high" }),
    ).toBe("openai/gpt-5#high");
    expect(
      formatSubagentModelReference({ providerID: "openai", modelID: "gpt-5", variant: "default" }),
    ).toBe("openai/gpt-5");
  });

  it("includes the subagent model and strict constraints in the orchestrator prompt", () => {
    const prompt = buildOrchestratorPrompt({
      enabled: true,
      permissionMode: "ask",
      subagentModel: { providerID: "cliproxy", modelID: "gpt-5.5" },
    });
    expect(prompt).toContain("ORCHESTRATOR");
    expect(prompt).toContain("STRICT PROHIBITION ON DIRECT EXECUTION");
    expect(prompt).toContain("STRICT PROHIBITION ON SHELL");
    expect(prompt).toContain('model: "cliproxy/gpt-5.5"');

    const withoutModel = buildOrchestratorPrompt({ enabled: true, permissionMode: "ask" });
    expect(withoutModel).toContain("Do not pass the `model` parameter");
    expect(withoutModel).toContain("STRICT PROHIBITION ON DIRECT EXECUTION");
    expect(withoutModel).toContain("STRICT PROHIBITION ON SHELL");
  });

  it("adds the goal flow to the prompt by default and omits it when turned off", () => {
    const withFlow = buildOrchestratorPrompt({
      enabled: true,
      permissionMode: "ask",
      subagentModel: { providerID: "cliproxy", modelID: "gpt-5.5" },
    });
    expect(withFlow).toContain("GOAL FLOW");
    expect(withFlow).toContain("cliproxy/gpt-5.5");
    expect(withFlow).toContain(GOAL_MARKER_OPEN);
    expect(withFlow.indexOf("GOAL FLOW")).toBeGreaterThan(
      withFlow.indexOf("ORCHESTRATION WORKFLOW"),
    );

    const withoutFlow = buildOrchestratorPrompt({
      enabled: true,
      permissionMode: "ask",
      goalFlow: false,
    });
    expect(withoutFlow).not.toContain("GOAL FLOW");
    expect(withoutFlow).not.toContain(GOAL_MARKER_OPEN);
  });

  it("extracts the objective from the first goal marker block", () => {
    expect(
      extractGoalObjective(
        `done\n${GOAL_MARKER_OPEN}\n- tests pass\n- build ok\n${GOAL_MARKER_CLOSE}`,
      ),
    ).toBe("- tests pass\n- build ok");
    expect(extractGoalObjective("no marker")).toBeUndefined();
    expect(extractGoalObjective(`${GOAL_MARKER_OPEN}unterminated`)).toBeUndefined();
    expect(extractGoalObjective(`${GOAL_MARKER_OPEN}  ${GOAL_MARKER_CLOSE}`)).toBeUndefined();
  });

  it("builds permission rules per mode and always allows delegation", () => {
    const allowAll = buildOrchestrationPermissions({ enabled: true, permissionMode: "allow_all" });
    expect(allowAll).toContainEqual({ action: "*", resource: "*", effect: "allow" });
    expect(allowAll.at(-1)).toEqual({ action: "subagent", resource: "*", effect: "allow" });

    const ask = buildOrchestrationPermissions({ enabled: true, permissionMode: "ask" });
    expect(ask).toContainEqual({ action: "shell", resource: "*", effect: "ask" });
    expect(ask).toContainEqual({ action: "edit", resource: "*", effect: "ask" });
    expect(ask.at(-1)).toEqual({ action: "subagent", resource: "*", effect: "allow" });

    const custom = buildOrchestrationPermissions({
      enabled: true,
      permissionMode: "custom",
      customPermissions: { shell: "deny" },
    });
    expect(custom).toContainEqual({ action: "shell", resource: "*", effect: "deny" });
    expect(custom).toContainEqual({ action: "edit", resource: "*", effect: "allow" });
    expect(custom).toContainEqual({ action: "webfetch", resource: "*", effect: "allow" });
    expect(custom).toContainEqual({ action: "external_directory", resource: "*", effect: "ask" });
  });

  it("strips only the bot-managed rule block", () => {
    const rules = [
      userRule,
      ...buildOrchestrationPermissions({ enabled: true, permissionMode: "allow_all" }),
    ];
    expect(stripOrchestrationPermissions(rules)).toEqual([userRule]);
    expect(stripOrchestrationPermissions(undefined)).toEqual([]);
  });

  it("applies instructions and permissions on enable, preserving existing rules", async () => {
    const { client, typed } = createClient([userRule]);
    const settings: OrchestrationSettings = { enabled: true, permissionMode: "allow_all" };

    await syncSessionOrchestration(typed, "local", "ses_1", settings);

    expect(client.session.instructions.entry.put).toHaveBeenCalledWith(
      expect.objectContaining({ sessionID: "ses_1", key: ORCHESTRATION_INSTRUCTION_KEY }),
    );
    expect(client.session.update).toHaveBeenCalledWith({
      sessionID: "ses_1",
      permissions: [userRule, ...buildOrchestrationPermissions(settings)],
    });

    await syncSessionOrchestration(typed, "local", "ses_1", settings);
    expect(client.session.get).toHaveBeenCalledTimes(1);
  });

  it("removes instructions and bot rules on disable", async () => {
    const settings: OrchestrationSettings = { enabled: true, permissionMode: "ask" };
    const { client, typed } = createClient(
      [userRule, ...buildOrchestrationPermissions(settings)],
      [{ key: ORCHESTRATION_INSTRUCTION_KEY }],
    );

    await syncSessionOrchestration(typed, "local", "ses_1", { ...settings, enabled: false });

    expect(client.session.instructions.entry.remove).toHaveBeenCalledWith({
      sessionID: "ses_1",
      key: ORCHESTRATION_INSTRUCTION_KEY,
    });
    expect(client.session.update).toHaveBeenCalledWith({
      sessionID: "ses_1",
      permissions: [userRule],
    });
  });

  it("does nothing on disable when the session was never orchestrated", async () => {
    const { client, typed } = createClient([userRule]);

    await syncSessionOrchestration(typed, "local", "ses_1", undefined);

    expect(client.session.instructions.entry.remove).not.toHaveBeenCalled();
    expect(client.session.update).not.toHaveBeenCalled();
  });
});
