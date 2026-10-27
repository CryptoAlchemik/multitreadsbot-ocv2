import { afterEach, describe, expect, it } from "vitest";
import { assistantRunState } from "../../src/bot/assistant-run-state.js";
import { clearAssistantRun, startAssistantRun } from "../../src/bot/assistant-run-dispatch.js";

describe("assistant run dispatch helpers", () => {
  afterEach(() => assistantRunState.__resetForTests());

  it("starts a run with the scoped route and selected agent/model", () => {
    const route = { serverId: "server-a", sessionId: "session-a" };
    startAssistantRun(route, {
      startedAt: 123,
      agent: "build",
      model: { providerID: "secret-provider", modelID: "model-a" },
    });

    expect(assistantRunState.getRun(route)).toMatchObject({
      startedAt: 123,
      configuredAgent: "build",
      configuredProviderID: "secret-provider",
      configuredModelID: "model-a",
    });
    expect(assistantRunState.getRun({ serverId: "server-b", sessionId: "session-a" })).toBeNull();
  });

  it("clears a run when dispatch rejects", async () => {
    const route = { serverId: "server-a", sessionId: "session-a" };
    const dispatch = async () => {
      startAssistantRun(route, {});
      try {
        throw new Error("dispatch failed");
      } catch (error) {
        clearAssistantRun(route, "dispatch_failed");
        throw error;
      }
    };

    await expect(dispatch()).rejects.toThrow("dispatch failed");
    expect(assistantRunState.getRun(route)).toBeNull();
  });
});
