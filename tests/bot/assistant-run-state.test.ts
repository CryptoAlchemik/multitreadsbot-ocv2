import { beforeEach, describe, expect, it } from "vitest";
import { assistantRunState } from "../../src/bot/assistant-run-state.js";

describe("bot/assistant-run-state", () => {
  beforeEach(() => {
    assistantRunState.__resetForTests();
  });

  it("stores and returns the active run", () => {
    assistantRunState.startRun("s1", {
      startedAt: 123,
      configuredAgent: "build",
      configuredProviderID: "openai",
      configuredModelID: "gpt-5",
    });

    expect(assistantRunState.getRun("s1")).toEqual({
      sessionId: "s1",
      startedAt: 123,
      configuredAgent: "build",
      configuredProviderID: "openai",
      configuredModelID: "gpt-5",
    });
  });

  it("clears the run after finish", () => {
    assistantRunState.startRun("s1", { startedAt: 123 });

    expect(assistantRunState.finishRun("s1", "done")).toEqual({
      sessionId: "s1",
      startedAt: 123,
      configuredAgent: undefined,
      configuredProviderID: undefined,
      configuredModelID: undefined,
    });
    expect(assistantRunState.getRun("s1")).toBeNull();
  });

  it("keeps active runs with the same session ID on separate servers", () => {
    // Given two servers whose session identifiers collide.
    const serverA = { serverId: "server-a", sessionId: "shared" };
    const serverB = { serverId: "server-b", sessionId: "shared" };
    assistantRunState.startRun(serverA, { startedAt: 100 });
    assistantRunState.startRun(serverB, { startedAt: 200 });

    // When one server completes its run.
    assistantRunState.finishRun(serverA, "completed");

    // Then the other server's run remains available for its final delivery.
    expect(assistantRunState.getRun(serverB)).toMatchObject({ startedAt: 200 });
  });
});
