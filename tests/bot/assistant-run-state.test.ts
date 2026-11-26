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

  it("records model and agent from a root step observation", () => {
    assistantRunState.startRun("s1", { startedAt: 123 });
    assistantRunState.observeStepStarted("s1", {
      sessionId: "s1",
      modelID: "argon",
      providerID: "cliproxy",
    });
    assistantRunState.setObservedAgent("s1", "plan", "s1");

    expect(assistantRunState.getRun("s1")).toMatchObject({
      configuredAgent: "plan",
      rootModelIDs: ["argon"],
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

  it("deduplicates completed steps and separates root and child usage", () => {
    assistantRunState.startRun("root", { startedAt: 10, configuredModelID: "fallback" });
    assistantRunState.observeStepStarted("root", { sessionId: "root", modelID: "observed" });
    assistantRunState.observeStepEnded("root", {
      eventId: "e1",
      sessionId: "root",
      tokens: { input: 5 },
    });
    assistantRunState.observeStepEnded("root", {
      eventId: "e1",
      sessionId: "root",
      tokens: { input: 5 },
    });
    assistantRunState.observeChildSession("root", "child", {
      modelID: "child-model",
      providerID: "secret",
    });
    assistantRunState.observeStepEnded("root", {
      eventId: "e2",
      sessionId: "child",
      tokens: { output: 7 },
    });
    assistantRunState.observeStepEnded("root", {
      eventId: "e3",
      sessionId: "child",
      tokens: { output: 3 },
    });

    expect(assistantRunState.getRun("root")).toMatchObject({
      rootTokens: { input: 5, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      childTokens: { input: 0, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      childSessionIds: ["child"],
      rootModelIDs: ["observed"],
    });
    expect(assistantRunState.getRun("root")?.configuredProviderID).toBeUndefined();
  });

  it("uses the observed agent in the final run snapshot", () => {
    assistantRunState.startRun("root", { startedAt: 0, configuredAgent: "plan" });
    assistantRunState.setObservedAgent("root", "build");

    expect(assistantRunState.getRun("root")?.configuredAgent).toBe("build");
  });

  it("ignores observed agent from child sessions and updates for root session", () => {
    assistantRunState.startRun("root", { startedAt: 0, configuredAgent: "build" });

    // Child session observation should be ignored
    assistantRunState.setObservedAgent("root", "general", "child-session-id");
    expect(assistantRunState.getRun("root")?.configuredAgent).toBe("build");

    // Root session observation should update the agent
    assistantRunState.setObservedAgent("root", "code", "root");
    expect(assistantRunState.getRun("root")?.configuredAgent).toBe("code");
  });

  it("ignores late observations after finish and replaces stale runs", () => {
    assistantRunState.startRun("root", { startedAt: 1 });
    assistantRunState.observeStepEnded("root", {
      eventId: "before",
      sessionId: "root",
      tokens: { input: 2 },
    });
    const finished = assistantRunState.finishRun("root", "done");
    assistantRunState.observeStepEnded("root", {
      eventId: "late",
      sessionId: "root",
      tokens: { input: 8 },
    });
    assistantRunState.startRun("root", { startedAt: 2 });
    expect(finished?.rootTokens?.input).toBe(2);
    expect(assistantRunState.getRun("root")?.rootTokens).toBeUndefined();
  });

  it("deduplicates event IDs per session and records observed zero separately from no event", () => {
    assistantRunState.startRun("root", { startedAt: 0 });
    assistantRunState.observeStepEnded("root", {
      eventId: "same",
      sessionId: "root",
      tokens: { input: 0 },
    });
    assistantRunState.observeStepEnded("root", {
      eventId: "same",
      sessionId: "child",
      tokens: { input: 9 },
    });
    expect(assistantRunState.getRun("root")).toMatchObject({
      rootTokens: { input: 0 },
      childTokens: { input: 9 },
    });
    assistantRunState.startRun("empty", { startedAt: 0 });
    expect(assistantRunState.getRun("empty")?.rootTokens).toBeUndefined();
  });

  it("does not expose mutable internal collections or metrics in snapshots", () => {
    assistantRunState.startRun("root", { startedAt: 0 });
    assistantRunState.observeStepEnded("root", {
      eventId: "e",
      sessionId: "root",
      modelID: "m",
      tokens: { input: 1 },
    });
    assistantRunState.observeChildSession("root", "child", { modelID: "cm" });
    const snapshot = assistantRunState.getRun("root")!;
    snapshot.rootModelIDs?.push("bad");
    snapshot.childModelIDs?.push("bad");
    snapshot.childSessionIds?.push("bad");
    snapshot.rootTokens!.input = 100;
    expect(assistantRunState.getRun("root")).toMatchObject({
      rootModelIDs: ["m"],
      childModelIDs: ["cm"],
      childSessionIds: ["child"],
      rootTokens: { input: 1 },
    });
  });
});
