import { describe, it, expect, beforeEach } from "vitest";
import {
  __resetSettingsForTests,
  setCurrentProject,
  getCurrentProject,
  setCurrentAgent,
  getCurrentAgent,
  setCurrentModel,
  getCurrentModel,
  setCurrentSession,
  getCurrentSession,
  markPendingSessionSelection,
  getPendingSessionSelection,
  clearPendingSessionSelection,
  setScopedPinnedMessageId,
  getScopedPinnedMessageId,
  getTtsSelection,
  isTtsEnabled,
  setSelectedServerId,
  setTtsEnabled,
  updateTtsSelection,
  getToolOutputMode,
  getScopeToolOutputMode,
  setToolOutputMode,
  getProjectToolOutputMode,
  setProjectToolOutputMode,
  resolveToolOutputMode,
  getOrchestrationSettings,
  setOrchestrationSettings,
  getGroupAllowedUserIds,
  setGroupAllowedUserIds,
  setTopicSessionBinding,
  clearTopicSessionBinding,
  getProjectTag,
  setProjectTag,
  getQuotaRoutingState,
  getSessionModelProfileOverride,
  resolveSessionModelProfile,
  setSessionModelProfileOverride,
  getDialogAutoTier,
  setDialogAutoTier,
  resolveAutomaticSessionModel,
  resolveAutomaticDialogModel,
  setQuotaRoutingState,
  applyClaudeQuotaEvidence,
  reconcileClaudeQuotaProtection,
  getEffectiveQuotaRoutingStatus,
  selectQuotaProfile,
  loadSettings,
  getDevopsSettings,
  setDevopsThreadId,
} from "../../src/settings/manager.js";

describe("project tags", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("stores tags per server and worktree", async () => {
    await setProjectTag("staging", "/a", "❤️");
    await setProjectTag(undefined, "/a", "🔥");

    expect(getProjectTag("staging", "/a")).toBe("❤️");
    expect(getProjectTag("default", "/a")).toBe("🔥");
    expect(getProjectTag("staging", "/b")).toBeUndefined();
  });

  it("removes a tag when set to empty", async () => {
    await setProjectTag("staging", "/a", "❤️");
    await setProjectTag("staging", "/a", undefined);

    expect(getProjectTag("staging", "/a")).toBeUndefined();
  });
});

describe("quota routing settings", () => {
  beforeEach(() => __resetSettingsForTests());

  it("keeps routing state across restart and unrelated settings save", async () => {
    await setQuotaRoutingState({
      configuredProfile: "economy",
      groupChatId: -100123,
      protection: {
        active: true,
        resetAt: { "5h": 1_800_000_000_000, "7d": 1_800_000_100_000 },
        confirmedAt: 1_700_000_000_000,
        latestOperatorProfile: "economy",
      },
      transitionId: "profile-transition",
    });
    await setDevopsThreadId(12345);
    __resetSettingsForTests();
    await loadSettings();

    expect(getQuotaRoutingState()).toEqual({
      configuredProfile: "economy",
      groupChatId: -100123,
      protection: {
        active: true,
        resetAt: { "5h": 1_800_000_000_000, "7d": 1_800_000_100_000 },
        confirmedAt: 1_700_000_000_000,
        latestOperatorProfile: "economy",
      },
      transitionId: "profile-transition",
    });
    expect(getDevopsSettings().threadId).toBe(12345);
  });

  it("falls back to the balanced profile for malformed persisted state", () => {
    expect(getQuotaRoutingState()).toEqual({ configuredProfile: "balanced" });
  });

  it("defaults to balanced and persists selected mode and protection evidence", async () => {
    expect(getQuotaRoutingState().configuredProfile).toBe("balanced");
    await setQuotaRoutingState({
      configuredProfile: "economy",
      groupChatId: -100123,
      transitionId: "mode:2->3",
      protection: {
        active: true,
        resetAt: { "7d": 123456 },
        confirmedAt: 123000,
        latestOperatorProfile: "economy",
      },
    });
    expect(getQuotaRoutingState()).toMatchObject({
      configuredProfile: "economy",
      groupChatId: -100123,
      protection: { active: true, resetAt: { "7d": 123456 }, confirmedAt: 123000 },
      transitionId: "mode:2->3",
    });
  });

  it("keeps session overrides isolated by server and session and resets to global profile", async () => {
    await setQuotaRoutingState({ configuredProfile: "balanced" });
    await setSessionModelProfileOverride("tenant-a", "session-a", "economy");
    expect(resolveSessionModelProfile("tenant-a", "session-a")).toBe("economy");
    expect(resolveSessionModelProfile("tenant-a", "session-b")).toBe("balanced");
    expect(resolveSessionModelProfile("tenant-b", "session-a")).toBe("balanced");
    await setQuotaRoutingState({ configuredProfile: "claude-primary" });
    expect(resolveSessionModelProfile("tenant-a", "session-a")).toBe("economy");
    await setSessionModelProfileOverride("tenant-a", "session-a", undefined);
    expect(getSessionModelProfileOverride("tenant-a", "session-a")).toBeUndefined();
    expect(resolveSessionModelProfile("tenant-a", "session-a")).toBe("claude-primary");
  });

  it("loads private session-profile sidecar overrides after settings reload", async () => {
    await setSessionModelProfileOverride("tenant-a", "session-a", "economy");
    __resetSettingsForTests();
    await loadSettings();
    expect(getSessionModelProfileOverride("tenant-a", "session-a")).toBe("economy");
  });

  it("resolves automatic tier through session profile and guard while preserving manual-path separation", async () => {
    await setSessionModelProfileOverride("tenant-a", "session-a", "claude-primary");
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "S")).toEqual({ providerID: "cliproxy", modelID: "claude-haiku-5-5" });
    await applyClaudeQuotaEvidence({ kind: "unknown", reason: "stale" }, 1000);
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "S")).toEqual({ providerID: "cliproxy", modelID: "gpt-6-luna" });
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "L")).toEqual({ providerID: "cliproxy", modelID: "gpt-6.3-astra" });
  });

  it("fails closed for unknown or stale quota even without an active protection record", async () => {
    // No applyClaudeQuotaEvidence and no persisted protection: the caller reports the quota as unknown/stale.
    await setSessionModelProfileOverride("tenant-a", "session-a", "claude-primary");
    expect(getQuotaRoutingState().protection).toBeUndefined();

    const unknown = { kind: "unknown", reason: "stale" } as const;
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "S", unknown)).toEqual({ providerID: "cliproxy", modelID: "gpt-6-luna" });
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "M", unknown)).toEqual({ providerID: "cliproxy", modelID: "gpt-6-luna" });
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "L", unknown)).toEqual({ providerID: "cliproxy", modelID: "gpt-6.3-astra" });

    // Known healthy quota keeps the profile mapping.
    const healthy = { kind: "known", fetchedAt: 1, remainingPercent: 90, windows: ["7d"], resetAt: { "7d": 9 } } as const;
    expect(await resolveAutomaticSessionModel("tenant-a", "session-a", "S", healthy)).toEqual({ providerID: "cliproxy", modelID: "claude-haiku-5-5" });
    expect(getQuotaRoutingState().protection).toBeUndefined();
  });

  it("never rewrites explicit pins under unknown quota", async () => {
    await setQuotaRoutingState({ configuredProfile: "claude-primary" });
    setCurrentModel({ providerID: "openai", modelID: "gpt-pinned", variant: "default" }, "dm:900");
    const unknown = { kind: "unknown", reason: "stale" } as const;
    // A pinned dialog is not an automatic selection: the resolver returns no automatic route.
    expect(resolveAutomaticDialogModel("dm:900", "S", unknown)).toBeUndefined();
    // An unpinned dialog under the same unknown quota is rerouted.
    expect(resolveAutomaticDialogModel("dm:901", "S", unknown)).toEqual({ providerID: "cliproxy", modelID: "gpt-6-luna" });
  });

  it("persists dialog Auto tier and defaults a new dialog to M", async () => {
    const dialog = "dm:123";
    expect(getDialogAutoTier(dialog)).toBe("M");
    await setDialogAutoTier(dialog, "L");
    __resetSettingsForTests();
    await loadSettings();
    expect(getDialogAutoTier(dialog)).toBe("L");
  });

  it("routes explicit Auto submissions using the selected dialog tier", async () => {
    await setDialogAutoTier("dm:123", "L");
    expect(resolveAutomaticDialogModel("dm:123", getDialogAutoTier("dm:123"))).toEqual({ providerID: "cliproxy", modelID: "gpt-6.3-astra" });
  });

  it("protects unknown quota and reconciles only after fresh recovery evidence", async () => {
    await applyClaudeQuotaEvidence({ kind: "unknown", reason: "stale" }, 1000);
    expect(getEffectiveQuotaRoutingStatus()).toMatchObject({ configuredProfile: "balanced", effectiveProfile: "balanced", protected: true });
    expect(getEffectiveQuotaRoutingStatus().modelByTier).toEqual({
      S: { providerID: "cliproxy", modelID: "gpt-6-luna" },
      M: { providerID: "cliproxy", modelID: "gpt-6-luna" },
      L: { providerID: "cliproxy", modelID: "gpt-6.3-astra" },
    });

    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: 900, remainingPercent: 70, windows: ["5h", "7d"], resetAt: { "5h": 1100, "7d": 2000 } }, 1000);
    expect(getQuotaRoutingState().protection?.active).toBe(true);

    await reconcileClaudeQuotaProtection(async () => ({ kind: "known", fetchedAt: 1200, remainingPercent: 31, windows: ["5h", "7d"], resetAt: { "5h": 4000, "7d": 5000 } }), 1200);
    expect(getQuotaRoutingState().protection?.active).toBe(false);
  });

  it("keeps unknown-quota protection until reset-time fresh evidence is confirmed", async () => {
    await applyClaudeQuotaEvidence({ kind: "unknown", reason: "stale" }, 1000);
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: 1500, remainingPercent: 70, windows: ["5h", "7d"], resetAt: { "5h": 3000, "7d": 4000 } }, 1500);
    await reconcileClaudeQuotaProtection(async () => ({ kind: "known", fetchedAt: 2000, remainingPercent: 71, windows: ["5h", "7d"], resetAt: { "5h": 3000, "7d": 4000 } }), 2000);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
    await applyClaudeQuotaEvidence({ kind: "unknown", reason: "stale" }, 3001);
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });

  it("retains latest operator profile while protected and exposes transition identity", async () => {
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: 1000, remainingPercent: 30, windows: ["5h", "7d"], resetAt: { "5h": 1500, "7d": 3000 } }, 1000);
    const firstTransition = getEffectiveQuotaRoutingStatus().transitionId;
    await selectQuotaProfile("economy");
    expect(getEffectiveQuotaRoutingStatus()).toMatchObject({ configuredProfile: "economy", effectiveProfile: "balanced", protectedProfile: "economy", protected: true });
    expect(getEffectiveQuotaRoutingStatus().transitionId).not.toBe(firstTransition);
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: 1001, remainingPercent: 80, windows: ["5h", "7d"], resetAt: { "5h": 2000, "7d": 3000 } }, 1001);
    await reconcileClaudeQuotaProtection(async () => ({ kind: "known", fetchedAt: 2001, remainingPercent: 40, windows: ["5h", "7d"], resetAt: { "5h": 4000, "7d": 5000 } }), 2001);
    expect(getEffectiveQuotaRoutingStatus()).toMatchObject({ configuredProfile: "economy", effectiveProfile: "economy", protected: false });
  });

  it("does not apply recovery evidence fetched before a newer protection transition", async () => {
    await applyClaudeQuotaEvidence({ kind: "known", fetchedAt: 1000, remainingPercent: 20, windows: ["5h", "7d"], resetAt: { "5h": 1500, "7d": 3000 } }, 1000);
    let resolveFresh: ((evidence: { kind: "known"; fetchedAt: number; remainingPercent: number; windows: readonly string[]; resetAt: Readonly<Record<string, number>> }) => void) | undefined;
    const pendingRecovery = reconcileClaudeQuotaProtection(() => new Promise((resolve) => { resolveFresh = resolve; }), 1600);
    await applyClaudeQuotaEvidence({ kind: "unknown", reason: "stale" }, 1600);
    resolveFresh?.({ kind: "known", fetchedAt: 1550, remainingPercent: 90, windows: ["5h", "7d"], resetAt: { "5h": 4000, "7d": 5000 } });
    await pendingRecovery;
    expect(getQuotaRoutingState().protection?.active).toBe(true);
  });
});

describe("General project changes do not rewrite existing topics", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("keeps a created topic project when General selects another project", () => {
    setCurrentProject({ id: "cli", worktree: "/var/opt/cli-tg", serverId: "local-v2" }, "chat:-100");
    setCurrentProject({ id: "cli", worktree: "/var/opt/cli-tg", serverId: "local-v2" }, "-100:24831");

    setCurrentProject(
      { id: "wt", worktree: "/var/opt/multitreadsbot-ocv2-wt", serverId: "local-v2" },
      "chat:-100",
    );

    expect(getCurrentProject("chat:-100")?.worktree).toBe("/var/opt/multitreadsbot-ocv2-wt");
    expect(getCurrentProject("-100:24831")?.worktree).toBe("/var/opt/cli-tg");
  });
});

describe("settings scoped values", () => {
  beforeEach(() => {
    __resetSettingsForTests();
  });

  it("persists pending selection only for the current session and clears by matching session", () => {
    const scopeKey = "chat:1:44";
    setCurrentSession({ id: "ses-44", title: "Topic", directory: "/repo" }, scopeKey);
    markPendingSessionSelection(scopeKey, "ses-44", "model");
    markPendingSessionSelection(scopeKey, "ses-44", "agent");
    expect(getPendingSessionSelection(scopeKey)).toEqual({ sessionId: "ses-44", model: true, agent: true });

    clearPendingSessionSelection(scopeKey, "ses-other");
    expect(getPendingSessionSelection(scopeKey)?.sessionId).toBe("ses-44");
    clearPendingSessionSelection(scopeKey, "ses-44");
    expect(getPendingSessionSelection(scopeKey)).toBeUndefined();
  });

  it("clears pending model independently from pending agent", () => {
    const scopeKey = "chat:1:44";
    setCurrentSession({ id: "ses-44", title: "Topic", directory: "/repo" }, scopeKey);
    markPendingSessionSelection(scopeKey, "ses-44", "model");
    markPendingSessionSelection(scopeKey, "ses-44", "agent");

    clearPendingSessionSelection(scopeKey, "ses-44", "model");

    expect(getPendingSessionSelection(scopeKey)).toEqual({ sessionId: "ses-44", agent: true });
  });

  it("stores tool output mode per scope and defaults to full", () => {
    expect(getToolOutputMode("chat:1:10")).toBe("full");

    setToolOutputMode("short", "chat:1:10");
    setToolOutputMode("off", "chat:1:20");

    expect(getToolOutputMode("chat:1:10")).toBe("short");
    expect(getToolOutputMode("chat:1:20")).toBe("off");
    expect(getToolOutputMode("chat:1:30")).toBe("full");

    setToolOutputMode(undefined, "chat:1:10");
    expect(getToolOutputMode("chat:1:10")).toBe("full");
    expect(getScopeToolOutputMode("chat:1:10")).toBeUndefined();
  });

  it("lets the topic mode win over the project mode set from General", async () => {
    setCurrentProject({ id: "p", worktree: "/repo", serverId: "staging" }, "chat:1:10");
    setCurrentProject({ id: "p", worktree: "/repo", serverId: "staging" }, "chat:1:20");
    expect(resolveToolOutputMode("chat:1:10")).toBeUndefined();

    await setProjectToolOutputMode("staging", "/repo", "off");
    expect(resolveToolOutputMode("chat:1:10")).toBe("off");
    expect(resolveToolOutputMode("chat:1:20")).toBe("off");

    setToolOutputMode("full", "chat:1:10");
    expect(resolveToolOutputMode("chat:1:10")).toBe("full");
    expect(resolveToolOutputMode("chat:1:20")).toBe("off");

    await setProjectToolOutputMode("staging", "/repo", undefined);
    expect(resolveToolOutputMode("chat:1:20")).toBeUndefined();
    expect(getProjectToolOutputMode("staging", "/repo")).toBeUndefined();
  });

  it("stores project per scope", () => {
    setCurrentProject({ id: "p-global", worktree: "/global" });
    setCurrentProject({ id: "p-a", worktree: "/a", serverId: "staging" }, "chat:1:10");
    setCurrentProject({ id: "p-b", worktree: "/b", serverId: "prod" }, "chat:1:20");

    expect(getCurrentProject("chat:1:10")?.id).toBe("p-a");
    expect(getCurrentProject("chat:1:10")?.serverId).toBe("staging");
    expect(getCurrentProject("chat:1:20")?.id).toBe("p-b");
    expect(getCurrentProject("chat:1:20")?.serverId).toBe("prod");
    expect(getCurrentProject("global")?.id).toBe("p-global");
    expect(getCurrentProject("global")?.serverId).toBe("default");
  });

  it("stores projects on the selected server for the scope", () => {
    setSelectedServerId("prod", "chat:-100");

    setCurrentProject(
      { id: "p-local", worktree: "/var/opt/opencode", serverId: "default" },
      "chat:-100",
    );

    expect(getCurrentProject("chat:-100")?.serverId).toBe("prod");
  });

  it("stores agent and model per scope", () => {
    setCurrentAgent("build");
    setCurrentModel({ providerID: "openai", modelID: "gpt-4", variant: "default" });

    setCurrentAgent("review", "dm:100");
    setCurrentModel({ providerID: "openai", modelID: "gpt-5", variant: "high" }, "dm:100");

    expect(getCurrentAgent("dm:100")).toBe("review");
    expect(getCurrentModel("dm:100")?.modelID).toBe("gpt-5");

    expect(getCurrentAgent("chat:999")).toBeUndefined();
    expect(getCurrentModel("chat:999")).toBeUndefined();

    expect(getCurrentAgent("global")).toBe("build");
    expect(getCurrentModel("global")?.modelID).toBe("gpt-4");
  });

  it("stores session and pinned message per scope", () => {
    setCurrentSession({ id: "ses-global", title: "Global", directory: "/global" });
    setCurrentSession(
      { id: "ses-topic", title: "Topic", directory: "/topic", serverId: "staging" },
      "-100:22",
    );
    setScopedPinnedMessageId("chat:-100", 10);
    setScopedPinnedMessageId("-100:22", 20);

    expect(getCurrentSession("global")?.id).toBe("ses-global");
    expect(getCurrentSession("global")?.serverId).toBe("default");
    expect(getCurrentSession("-100:22")?.id).toBe("ses-topic");
    expect(getCurrentSession("-100:22")?.serverId).toBe("staging");
    expect(getScopedPinnedMessageId("chat:-100")).toBe(10);
    expect(getScopedPinnedMessageId("-100:22")).toBe(20);
  });

  it("stores TTS preference globally", () => {
    setTtsEnabled(true);

    expect(isTtsEnabled()).toBe(true);
    expect(isTtsEnabled("dm:100")).toBe(false);

    setTtsEnabled(false);

    expect(isTtsEnabled("global")).toBe(false);
  });

  it("stores and clears the TTS wizard selection", () => {
    expect(getTtsSelection()).toEqual({});

    updateTtsSelection({ provider: "piper", piperVoice: "ru_RU-denis-medium" });
    updateTtsSelection({ geminiModel: "gemini-3.8-flash-tts" });

    expect(getTtsSelection()).toEqual({
      provider: "piper",
      piperVoice: "ru_RU-denis-medium",
      geminiModel: "gemini-3.8-flash-tts",
    });

    updateTtsSelection({ provider: undefined, piperVoice: undefined, geminiModel: undefined });

    expect(getTtsSelection()).toEqual({});
  });

  it("normalizes general-topic aliases to the chat general scope", () => {
    setCurrentProject({ id: "p-general", worktree: "/general" }, "-100:1");

    expect(getCurrentProject("-100:1")?.id).toBe("p-general");
    expect(getCurrentProject("-100:1")?.serverId).toBe("default");
    expect(getCurrentProject("chat:-100")?.id).toBe("p-general");
  });

  it("stores orchestration settings per scope and clears them", () => {
    setOrchestrationSettings(
      {
        enabled: true,
        permissionMode: "custom",
        subagentModel: { providerID: "openai", modelID: "gpt-5" },
        customPermissions: { shell: "deny" },
      },
      "chat:1:10",
    );

    expect(getOrchestrationSettings("chat:1:10")).toEqual({
      enabled: true,
      permissionMode: "custom",
      subagentModel: { providerID: "openai", modelID: "gpt-5" },
      customPermissions: { shell: "deny" },
    });
    expect(getOrchestrationSettings("chat:1:20")).toBeUndefined();

    setOrchestrationSettings(undefined, "chat:1:10");
    expect(getOrchestrationSettings("chat:1:10")).toBeUndefined();
  });

  it("keeps group allowed users when the last topic binding is removed", () => {
    setGroupAllowedUserIds(-1001, [5, 5, 7, -1]);
    setTopicSessionBinding("-1001:3", {
      scopeKey: "-1001:3",
      chatId: -1001,
      threadId: 3,
      sessionId: "s1",
      projectId: "p1",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });

    clearTopicSessionBinding("-1001:3");

    expect(getGroupAllowedUserIds(-1001)).toEqual([5, 7]);
    expect(getGroupAllowedUserIds(-1002)).toEqual([]);
  });
});
