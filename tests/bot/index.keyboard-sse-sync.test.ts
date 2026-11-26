import { describe, expect, it } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { getCurrentModel, getCurrentAgent, setCurrentModel, setCurrentAgent } from "../../src/settings/manager.js";
import { selectModel } from "../../src/model/manager.js";
import { selectAgent } from "../../src/agent/manager.js";
import { markPendingSessionSelection, getPendingSessionSelection, clearPendingSessionSelection } from "../../src/settings/manager.js";

describe("OpenCode SSE selection event keyboard sync", () => {
  it("updates keyboardManager and settings on model.selected and agent.selected for root session", () => {
    const scopeKey = "-100123:55";
    keyboardManager.initialize({} as never, -100123, scopeKey);

    setCurrentModel({ providerID: "openai", modelID: "gpt-5.4", variant: "default" }, scopeKey);
    setCurrentAgent("build", scopeKey);
    keyboardManager.updateModel({ providerID: "openai", modelID: "gpt-5.4", variant: "default" }, scopeKey);
    keyboardManager.updateAgent("build", scopeKey);

    // Simulate model.selected sync logic
    const modelObs = { providerID: "anthropic", modelID: "claude-3-7-sonnet" };
    const currentModel = getCurrentModel(scopeKey)!;
    const updatedModel = { ...currentModel, ...modelObs };
    selectModel(updatedModel, scopeKey);
    keyboardManager.updateModel(updatedModel, scopeKey);

    // Simulate agent.selected sync logic
    const agentObs = "plan";
    selectAgent(agentObs, scopeKey);
    keyboardManager.updateAgent(agentObs, scopeKey);

    const state = keyboardManager.getState(scopeKey);
    expect(state?.currentModel.modelID).toBe("claude-3-7-sonnet");
    expect(state?.currentModel.providerID).toBe("anthropic");
    expect(state?.currentAgent).toBe("plan");
    expect(getCurrentModel(scopeKey)?.modelID).toBe("claude-3-7-sonnet");
    expect(getCurrentAgent(scopeKey)).toBe("plan");

    keyboardManager.clear(scopeKey);
  });

  it("keeps a newer Telegram choice when an older SSE observation arrives", () => {
    const scopeKey = "-100123:55";
    setCurrentModel({ providerID: "openai", modelID: "telegram-choice", variant: "fast" }, scopeKey);
    setCurrentAgent("telegram-agent", scopeKey);
    markPendingSessionSelection(scopeKey, "session-1", "model");
    markPendingSessionSelection(scopeKey, "session-1", "agent");
    const observedModel = { providerID: "anthropic", modelID: "old-run-model" };

    const pending = getPendingSessionSelection(scopeKey);
    const isModelPending = Boolean(pending?.sessionId === "session-1" && pending.model);
    const isAgentPending = Boolean(pending?.sessionId === "session-1" && pending.agent);

    if (!isModelPending) {
      selectModel({ ...getCurrentModel(scopeKey)!, ...observedModel }, scopeKey);
    }
    if (!isAgentPending) {
      selectAgent("old-run-agent", scopeKey);
    }

    expect(getCurrentModel(scopeKey)?.modelID).toBe("telegram-choice");
    expect(getCurrentAgent(scopeKey)).toBe("telegram-agent");
    clearPendingSessionSelection(scopeKey, "session-1");
    keyboardManager.clear(scopeKey);
  });

  it("handles independent model and agent pending selections correctly", () => {
    const scopeKey = "-100123:56";
    setCurrentModel({ providerID: "openai", modelID: "model-choice", variant: "fast" }, scopeKey);
    setCurrentAgent("agent-choice", scopeKey);

    // Only model is pending
    markPendingSessionSelection(scopeKey, "session-2", "model");
    let pending = getPendingSessionSelection(scopeKey);
    if (!pending?.model) {
      selectModel({ providerID: "anthropic", modelID: "old-model" }, scopeKey);
    }
    if (!pending?.agent) {
      selectAgent("new-observed-agent", scopeKey);
    }
    expect(getCurrentModel(scopeKey)?.modelID).toBe("model-choice");
    expect(getCurrentAgent(scopeKey)).toBe("new-observed-agent");

    // Clear pending model
    clearPendingSessionSelection(scopeKey, "session-2", "model");
    pending = getPendingSessionSelection(scopeKey);
    expect(pending).toBeUndefined();

    // Now SSE model update applies
    if (!pending?.model) {
      selectModel({ providerID: "anthropic", modelID: "sse-model" }, scopeKey);
    }
    expect(getCurrentModel(scopeKey)?.modelID).toBe("sse-model");

    keyboardManager.clear(scopeKey);
  });
});
