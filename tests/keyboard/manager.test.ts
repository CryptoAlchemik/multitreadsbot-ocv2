import { describe, expect, it } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { contextStateManager } from "../../src/context/manager.js";
import {
  setCurrentSession,
  setCurrentModel,
  setCurrentAgent,
  clearSession,
  clearCurrentModel,
  clearCurrentAgent,
} from "../../src/settings/manager.js";
import { registerTopicSessionBinding, removeTopicBinding } from "../../src/topic/manager.js";

function getButtonText(button: string | { text: string }): string {
  return typeof button === "string" ? button : button.text;
}

describe("keyboard/manager", () => {
  it("lazy hydrates state from settings when isInitialized is called after restart", () => {
    const scopeKey = "-100123:99";
    setCurrentSession(
      { serverId: "local", id: "ses_test", title: "Test Topic", directory: "/tmp/test" },
      scopeKey,
    );
    setCurrentModel({ providerID: "openai", modelID: "gpt-5.4", variant: "default" }, scopeKey);
    setCurrentAgent("build", scopeKey);

    // Clear in-memory state
    keyboardManager.clear(scopeKey);

    // isInitialized should check settings and lazy hydrate
    expect(keyboardManager.isInitialized(scopeKey)).toBe(true);
    const state = keyboardManager.getState(scopeKey);
    expect(state?.currentModel.modelID).toBe("gpt-5.4");
    expect(state?.currentAgent).toBe("build");
    expect(keyboardManager.getKeyboard(scopeKey)).toBeDefined();

    keyboardManager.clear(scopeKey);
    clearSession(scopeKey);
    clearCurrentModel(scopeKey);
    clearCurrentAgent(scopeKey);
  });
  it("uses shared context state for bound topic scopes", async () => {
    const scopeKey = "-100123:77";

    registerTopicSessionBinding({
      serverId: "local",
      scopeKey,
      chatId: -100123,
      threadId: 77,
      sessionId: "ses_context",
      projectId: "project",
      projectWorktree: "/repo",
      topicName: "Context",
      status: "active",
    });

    keyboardManager.updateAgent("build", scopeKey);
    keyboardManager.updateModel(
      {
        providerID: "openai",
        modelID: "gpt-5.4",
        variant: "default",
      },
      scopeKey,
    );
    keyboardManager.updateContext(0, 1_100_000, scopeKey);

    contextStateManager.update(42_000, 1_100_000, scopeKey);

    const keyboard = keyboardManager.getKeyboard(scopeKey);

    expect(keyboard).toBeDefined();
    expect(getButtonText(keyboard!.keyboard[0][0])).toBe("📊 42K / 1.1M (4%)");

    contextStateManager.clear(scopeKey);
    keyboardManager.clear(scopeKey);
    removeTopicBinding(-100123, 77);
    clearSession(scopeKey);
  });

  it("clears in-memory keyboard and context state while preserving persisted scope settings", async () => {
    const clearedScopeKey = "-100123:90";
    const preservedScopeKey = "-100123:91";

    registerTopicSessionBinding({
      serverId: "local",
      scopeKey: clearedScopeKey,
      chatId: -100123,
      threadId: 90,
      sessionId: "ses_cleared",
      projectId: "project",
      projectWorktree: "/repo",
      topicName: "Preserved",
      status: "active",
    });

    keyboardManager.updateAgent("build", clearedScopeKey);
    keyboardManager.updateAgent("build", preservedScopeKey);
    setCurrentAgent("build", clearedScopeKey);
    setCurrentAgent("build", preservedScopeKey);
    keyboardManager.updateContext(42_000, 1_100_000, clearedScopeKey);
    keyboardManager.updateContext(21_000, 1_100_000, preservedScopeKey);

    keyboardManager.clear(clearedScopeKey);

    // clear() drops in-memory state; persisted settings intentionally hydrate on demand.
    expect(keyboardManager.getKeyboard(clearedScopeKey)).toBeDefined();
    expect(contextStateManager.get(clearedScopeKey)).toBeNull();
    expect(keyboardManager.getKeyboard(preservedScopeKey)).toBeDefined();
    expect(contextStateManager.get(preservedScopeKey)).toEqual({
      tokensUsed: 21_000,
      tokensLimit: 1_100_000,
    });

    keyboardManager.clear(preservedScopeKey);
    clearCurrentAgent(clearedScopeKey);
    clearCurrentAgent(preservedScopeKey);
    removeTopicBinding(-100123, 90);
    removeTopicBinding(-100123, 91);
    clearSession(preservedScopeKey);
    clearSession(clearedScopeKey);
  });
});
