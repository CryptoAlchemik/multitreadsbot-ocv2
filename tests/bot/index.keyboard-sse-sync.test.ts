import { describe, expect, it } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { getCurrentModel, getCurrentAgent, setCurrentModel, setCurrentAgent } from "../../src/settings/manager.js";
import { selectModel } from "../../src/model/manager.js";
import { selectAgent } from "../../src/agent/manager.js";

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
});
