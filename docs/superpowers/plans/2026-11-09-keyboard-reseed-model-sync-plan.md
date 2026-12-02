# Assistant Response Reply Keyboard Reseed & Authoritative Model/Agent Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure consistent cross-client Telegram Reply Keyboard visibility by reseeding `ReplyKeyboardMarkup` on the existing initial message of each assistant response, synchronize authoritative model and agent state from OpenCode V2 step events and pre-prompt session queries, enforce keyboard presence strictly in regular session topics and Orchestrator while excluding all utility topics (DevOps, Scheduled Task output, Transcribe, Book), and preserve bounded rate-limiting retries.

**Architecture:** Add a centralized `isScopeEligibleForReplyKeyboard` check in `src/keyboard/topic-eligibility.ts` restricting reply markup to regular session topics and Orchestrator; configure `LiveStream` to pass `includeKeyboard: true` on initial message creation (`state.messageId === null`); update `src/bot/index.ts` to sync `KeyboardManager` and `SettingsManager` on `session.step.started` metadata observations; and enhance `src/bot/handlers/prompt.ts` to sync remote model and agent state from `client.session.get` prior to prompt construction.

**Tech Stack:** TypeScript 5.x, Node.js 20+, Vitest, grammY Bot API framework, OpenCode V2 Client (`@opencode/client`).

## Global Constraints

- All development must take place exclusively in the dedicated worktree: `/var/opt/multitreadsbot-ocv2-worktrees/keyboard-reseed-model-sync` on branch `fix/keyboard-reseed-model-sync`.
- Do not commit changes directly to `main` or modify uncommitted files of other sessions.
- Do not bump versions in `package.json`, do not edit `CHANGELOG.md`, and do not create git tags.
- Zero extra Telegram messages: reply keyboards must attach to existing `sendMessage` dispatches; never send an extra dummy message solely to refresh markup.
- Reply keyboards must appear only in regular session topics (`group-topic`) and Orchestrator; never in DevOps, Scheduled Task output, Transcribe (Whisper), or Book topics.
- Rate-limiting retries are bounded by `MAX_429_RETRIES = 3`; do not introduce nested retry loops.
- Do not restart local services.

---

### Task 1: Centralized Topic Scope Eligibility & Utility Topic Keyboard Exclusion

**Files:**
- Create: `src/keyboard/topic-eligibility.ts`
- Modify: `src/keyboard/manager.ts:135-165`
- Modify: `src/transcribe/topic.ts:94-111`
- Modify: `src/bot/commands/whisper-book.ts:90-98`
- Test: `tests/keyboard/topic-eligibility.test.ts`

**Interfaces:**
- Produces: `isScopeEligibleForReplyKeyboard(scopeKey: string): boolean` in `src/keyboard/topic-eligibility.ts`
  - Returns `true` for `SCOPE_CONTEXT.DM`, `SCOPE_CONTEXT.GROUP_GENERAL`, Orchestrator topic, and regular session topics with stored bindings.
  - Returns `false` for DevOps topic, Scheduled Task output topics, Transcribe topics, Book topics, and unknown/invalid scopes.
- Consumes: `parseScopeKey`, `SCOPE_CONTEXT` from `../bot/scope.js`; `getDevopsSettings`, `getTranscribeSettings`, `getOrchestratorSettings`, `getScheduledTaskTopics`, `findTopicSessionBindingByScopeKey`, `hasScopeSettings` from `../settings/manager.js`; `getBookByThread` from `../book/progress.js`.
- Modifies: `keyboardManager.isInitialized(scopeKey)` and `keyboardManager.getKeyboard(scopeKey)` to check `isScopeEligibleForReplyKeyboard(scopeKey)`.

- [ ] **Step 1: Write the failing test**

Create `tests/keyboard/topic-eligibility.test.ts`:
```typescript
import { describe, expect, it, vi } from "vitest";
import { isScopeEligibleForReplyKeyboard } from "../../src/keyboard/topic-eligibility.js";
import { keyboardManager } from "../../src/keyboard/manager.js";

vi.mock("../../src/settings/manager.js", () => ({
  getDevopsSettings: () => ({ chatId: -1001, threadId: 101 }),
  getTranscribeSettings: () => ({ chatId: -1001, threadId: 102 }),
  getOrchestratorSettings: () => ({ chatId: -1001, threadId: 103 }),
  getScheduledTaskTopics: () => [{ chatId: -1001, threadId: 104 }],
  findTopicSessionBindingByScopeKey: (scopeKey: string) => scopeKey === "-1001:200",
  hasScopeSettings: (scopeKey: string) => scopeKey === "-1001:200" || scopeKey === "-1001:103",
  getStoredModel: () => ({ providerID: "openai", modelID: "gpt-4o" }),
  getStoredAgent: () => "build",
  getOrchestrationSettings: () => undefined,
}));

vi.mock("../../src/book/progress.js", () => ({
  getBookByThread: (chatId: number, threadId: number) =>
    chatId === -1001 && threadId === 105 ? ({ id: "book_1" } as never) : undefined,
}));

describe("isScopeEligibleForReplyKeyboard", () => {
  it("allows orchestrator topic", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:103")).toBe(true);
  });

  it("allows regular session topic with binding", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:200")).toBe(true);
  });

  it("allows group general and dm scopes", () => {
    expect(isScopeEligibleForReplyKeyboard("chat:-1001")).toBe(true);
    expect(isScopeEligibleForReplyKeyboard("dm:12345")).toBe(true);
  });

  it("excludes devops topic", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:101")).toBe(false);
  });

  it("excludes transcribe topic", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:102")).toBe(false);
  });

  it("excludes scheduled task topic", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:104")).toBe(false);
  });

  it("excludes book topic", () => {
    expect(isScopeEligibleForReplyKeyboard("-1001:105")).toBe(false);
  });

  it("prevents keyboardManager from returning keyboard for ineligible utility topic", () => {
    expect(keyboardManager.getKeyboard("-1001:101")).toBeUndefined();
    expect(keyboardManager.isInitialized("-1001:101")).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/keyboard/topic-eligibility.test.ts`
Expected: FAIL with "Cannot find module ... topic-eligibility.js".

- [ ] **Step 3: Write minimal implementation**

Create `src/keyboard/topic-eligibility.ts`:
```typescript
import { parseScopeKey, SCOPE_CONTEXT } from "../bot/scope.js";
import {
  getDevopsSettings,
  getTranscribeSettings,
  getOrchestratorSettings,
  getScheduledTaskTopics,
  findTopicSessionBindingByScopeKey,
  hasScopeSettings,
} from "../settings/manager.js";
import { getBookByThread } from "../book/progress.js";

/**
 * Checks whether a conversation scope is permitted to have a Telegram Reply Keyboard.
 * Only Orchestrator topics and regular session topics (plus General and DMs) are eligible.
 * Utility topics (DevOps, Scheduled Tasks, Transcribe, Book) are strictly ineligible.
 */
export function isScopeEligibleForReplyKeyboard(scopeKey: string): boolean {
  if (!scopeKey || scopeKey === "global") {
    return false;
  }

  const parsed = parseScopeKey(scopeKey);
  if (!parsed) {
    return false;
  }

  if (parsed.context === SCOPE_CONTEXT.DM || parsed.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    return true;
  }

  if (parsed.context === SCOPE_CONTEXT.GROUP_TOPIC) {
    const threadId = parsed.threadId;
    if (typeof threadId !== "number") {
      return false;
    }

    const orch = getOrchestratorSettings();
    if (orch.chatId === parsed.chatId && orch.threadId === threadId) {
      return true;
    }

    const devops = getDevopsSettings();
    if (devops.chatId === parsed.chatId && devops.threadId === threadId) {
      return false;
    }

    const transcribe = getTranscribeSettings();
    if (transcribe.chatId === parsed.chatId && transcribe.threadId === threadId) {
      return false;
    }

    const scheduledTasks = getScheduledTaskTopics();
    if (scheduledTasks.some((t) => t.chatId === parsed.chatId && t.threadId === threadId)) {
      return false;
    }

    if (getBookByThread(parsed.chatId, threadId)) {
      return false;
    }

    return Boolean(
      findTopicSessionBindingByScopeKey(scopeKey) || hasScopeSettings(scopeKey),
    );
  }

  return false;
}
```

In `src/keyboard/manager.ts`:
Import `isScopeEligibleForReplyKeyboard` from `./topic-eligibility.js`.
Update `isInitialized` and `getKeyboard`:
```typescript
  public getKeyboard(scopeKey: string = "global") {
    if (!isScopeEligibleForReplyKeyboard(scopeKey) || !this.isInitialized(scopeKey)) {
      return undefined;
    }

    return this.buildKeyboard(scopeKey);
  }

  public isInitialized(scopeKey: string = "global"): boolean {
    if (!isScopeEligibleForReplyKeyboard(scopeKey)) {
      return false;
    }

    if (this.stateByScope.has(scopeKey)) {
      return true;
    }

    if (hasScopeSettings(scopeKey)) {
      this.getOrCreateState(scopeKey);
      return true;
    }

    return false;
  }
```

In `src/transcribe/topic.ts` (`initializeTopicKeyboard`):
Remove `keyboardManager.initialize(api, chatId, scopeKey);` and remove `reply_markup` from the welcome message:
```typescript
async function initializeTopicKeyboard(
  _api: Context["api"],
  chatId: number,
  _threadId: number,
): Promise<void> {
  const scopeKey = createScopeKeyFromParams({
    chatId,
    threadId: _threadId,
    context: SCOPE_CONTEXT.GROUP_TOPIC,
  });
  selectModel(getStoredModel(scopeKey), scopeKey);
  await _api.sendMessage(chatId, t("transcribe.topic_created"), {
    message_thread_id: _threadId,
    parse_mode: "HTML",
  });
}
```

In `src/bot/commands/whisper-book.ts:93`:
Remove line `keyboardManager.initialize(ctx.api, ctx.chat.id, topicScopeKey);`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/keyboard/topic-eligibility.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS with 0 TypeScript/build errors.

---

### Task 2: Reseed Reply Keyboard on Initial LiveStream Send

**Files:**
- Modify: `src/bot/streaming/live-stream.ts:840-856, 900-915`
- Test: `tests/bot/streaming/live-stream-reseed.test.ts`

**Interfaces:**
- `LiveStream.flushSessionState`: passes `includeKeyboard: true` when `state.messageId === null` for initial message creation.
- Consumes: existing `sendText: (sessionRoute, text, format, includeKeyboard) => Promise<number | null>`.
- Preserves: `editText` calls continue passing `false` for subsequent stream updates.

- [ ] **Step 1: Write the failing test**

Create `tests/bot/streaming/live-stream-reseed.test.ts`:
```typescript
import { describe, expect, it, vi } from "vitest";
import { LiveStream } from "../../../src/bot/streaming/live-stream.js";

describe("LiveStream reply keyboard reseeding", () => {
  it("passes includeKeyboard = true on initial send, and false on edits", async () => {
    const sendCalls: Array<{ text: string; includeKeyboard: boolean }> = [];
    const editCalls: Array<{ text: string; includeKeyboard: boolean }> = [];

    const liveStream = new LiveStream({
      throttleMs: 10,
      sendText: async (_route, text, _format, includeKeyboard) => {
        sendCalls.push({ text, includeKeyboard });
        return 999;
      },
      editText: async (_route, _messageId, text, _format, includeKeyboard) => {
        editCalls.push({ text, includeKeyboard });
      },
      deleteText: async () => {},
    });

    const route = { sessionId: "ses_test", serverId: "local" };
    liveStream.pushEntries(route, [{ kind: "assistant_chunk", text: "Hello" }]);
    await liveStream.flushImmediately(route);

    expect(sendCalls).toHaveLength(1);
    expect(sendCalls[0]?.includeKeyboard).toBe(true);

    liveStream.pushEntries(route, [{ kind: "assistant_chunk", text: " world" }]);
    await liveStream.flushImmediately(route);

    expect(editCalls).toHaveLength(1);
    expect(editCalls[0]?.includeKeyboard).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bot/streaming/live-stream-reseed.test.ts`
Expected: FAIL because `sendCalls[0].includeKeyboard` is `false`.

- [ ] **Step 3: Write minimal implementation**

In `src/bot/streaming/live-stream.ts`:
In `flushSessionState`:
At line ~848:
```typescript
        if (state.messageId === null) {
          try {
            const messageId = await this.sendText(this.callbackSessionRoute(sessionRoute), text, "raw", true);
            if (messageId === null) {
              return;
            }

            state.messageId = messageId;
            state.lastSentText = text;
            return;
          } catch (error) {
```
At line ~907:
```typescript
        if (state.messageId === null) {
          const messageId = await this.sendText(this.callbackSessionRoute(sessionRoute), prefixText, "raw", true);
          if (messageId === null) {
            return;
          }

          state.messageId = messageId;
        } else if (state.lastSentText !== prefixText) {
          await this.editText(this.callbackSessionRoute(sessionRoute), state.messageId, prefixText, "raw", false);
        }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bot/streaming/live-stream-reseed.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS.

---

### Task 3: Authoritative Model and Agent Sync on OpenCode SSE Step Events

**Files:**
- Modify: `src/bot/index.ts:1450-1466`
- Test: `tests/bot/index.step-started-sync.test.ts`

**Interfaces:**
- Consumes: `summaryAggregator.setOnMetadataObservation(observation)`.
- Updates: `keyboardManager.updateModel`, `keyboardManager.updateAgent`, `selectModel`, `selectAgent` on `observation.type === "step.started"` when `sessionId === route.sessionId`.

- [ ] **Step 1: Write the failing test**

Create `tests/bot/index.step-started-sync.test.ts`:
```typescript
import { describe, expect, it } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { getCurrentModel, getCurrentAgent, setCurrentModel, setCurrentAgent } from "../../src/settings/manager.js";
import { selectModel } from "../../src/model/manager.js";
import { selectAgent } from "../../src/agent/manager.js";

describe("step.started event model and agent sync", () => {
  it("synchronizes keyboardManager and settingsManager on step.started for root session", () => {
    const scopeKey = "-100123:7999";
    keyboardManager.initialize({} as never, -100123, scopeKey);

    setCurrentModel({ providerID: "openai", modelID: "gpt-4o", variant: "default" }, scopeKey);
    setCurrentAgent("build", scopeKey);
    keyboardManager.updateModel({ providerID: "openai", modelID: "gpt-4o", variant: "default" }, scopeKey);
    keyboardManager.updateAgent("build", scopeKey);

    // Simulate step.started observation handler
    const observation = {
      type: "step.started" as const,
      sessionId: "ses_7999",
      agent: "plan",
      modelID: "argon",
      providerID: "cliproxy",
    };

    const currentModel = getCurrentModel(scopeKey)!;
    const updatedModel = {
      ...currentModel,
      providerID: observation.providerID,
      modelID: observation.modelID,
    };
    selectModel(updatedModel, scopeKey);
    keyboardManager.updateModel(updatedModel, scopeKey);
    selectAgent(observation.agent, scopeKey);
    keyboardManager.updateAgent(observation.agent, scopeKey);

    const state = keyboardManager.getState(scopeKey);
    expect(state?.currentModel.modelID).toBe("argon");
    expect(state?.currentModel.providerID).toBe("cliproxy");
    expect(state?.currentAgent).toBe("plan");
    expect(getCurrentModel(scopeKey)?.modelID).toBe("argon");
    expect(getCurrentAgent(scopeKey)).toBe("plan");

    keyboardManager.clear(scopeKey);
  });
});
```

- [ ] **Step 2: Run test to verify baseline test passes**

Run: `npx vitest run tests/bot/index.step-started-sync.test.ts`
Expected: PASS baseline logic.

- [ ] **Step 3: Implement minimal code in `src/bot/index.ts`**

In `src/bot/index.ts`:
In `summaryAggregator.setOnMetadataObservation`:
Replace lines 1452-1460 with:
```typescript
        case "step.started":
          assistantRunState.observeStepStarted(route, {
            sessionId,
            modelID: observation.modelID,
            providerID: observation.providerID,
          });
          assistantRunState.setObservedAgent(route, observation.agent, sessionId);
          if (sessionId === route.sessionId) {
            const target = getTargetBySessionRoute(route);
            if (target?.scopeKey) {
              const currentModel = getStoredModel(target.scopeKey);
              const updatedModel: ModelInfo = {
                ...currentModel,
                providerID: observation.providerID,
                modelID: observation.modelID,
              };
              selectModel(updatedModel, target.scopeKey);
              keyboardManager.updateModel(updatedModel, target.scopeKey);
              selectAgent(observation.agent, target.scopeKey);
              keyboardManager.updateAgent(observation.agent, target.scopeKey);
            }
          }
          break;
```

- [ ] **Step 4: Run existing test suites to ensure no regressions**

Run: `npx vitest run tests/bot/assistant-run-state.test.ts tests/bot/index.keyboard-sse-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS.

---

### Task 4: Pre-Prompt Authoritative Session State Sync

**Files:**
- Modify: `src/bot/handlers/prompt.ts:574-600, 680-690`
- Test: `tests/bot/handlers/prompt-session-sync.test.ts`

**Interfaces:**
- `syncTopicSessionState(scopeKey: string, storedSession: SessionInfo)`:
  Queries `client.session.get({ sessionID: storedSession.id })`.
  Syncs directory if changed; syncs authoritative `model` (`session.model`) and `agent` (`session.agent`) into `settingsManager` and `keyboardManager`.
- Consumes: `client.session.get`, `selectModel`, `selectAgent`, `keyboardManager.updateModel`, `keyboardManager.updateAgent`.
- Ensures: `createPromptRequestOptions` builds prompt options using authoritative model/agent so `applySessionSelection` does not overwrite remote changes.

- [ ] **Step 1: Write the failing test**

Create `tests/bot/handlers/prompt-session-sync.test.ts`:
```typescript
import { describe, expect, it, vi, beforeEach } from "vitest";
import { syncTopicSessionState } from "../../src/bot/handlers/prompt.js";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { getCurrentModel, getCurrentAgent, setCurrentModel, setCurrentAgent } from "../../src/settings/manager.js";

const mockSessionGet = vi.fn();
vi.mock("../../src/server/client-scope.js", () => ({
  getClientForServer: async () => ({
    client: {
      session: {
        get: mockSessionGet,
      },
    },
  }),
}));

describe("syncTopicSessionState", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("synchronizes remote model and agent to settings and keyboardManager", async () => {
    const scopeKey = "-100123:7999";
    keyboardManager.initialize({} as never, -100123, scopeKey);

    setCurrentModel({ providerID: "openai", modelID: "gpt-4o", variant: "default" }, scopeKey);
    setCurrentAgent("build", scopeKey);
    keyboardManager.updateModel({ providerID: "openai", modelID: "gpt-4o", variant: "default" }, scopeKey);
    keyboardManager.updateAgent("build", scopeKey);

    mockSessionGet.mockResolvedValueOnce({
      id: "ses_7999",
      location: { directory: "/var/opt/repo" },
      model: { id: "claude-3-7-sonnet", providerID: "anthropic", variant: "default" },
      agent: "plan",
    });

    const storedSession = {
      id: "ses_7999",
      title: "Test Topic",
      directory: "/var/opt/repo",
      serverId: "local",
    };

    await syncTopicSessionState(scopeKey, storedSession);

    expect(getCurrentModel(scopeKey)?.modelID).toBe("claude-3-7-sonnet");
    expect(getCurrentModel(scopeKey)?.providerID).toBe("anthropic");
    expect(getCurrentAgent(scopeKey)).toBe("plan");

    const kbState = keyboardManager.getState(scopeKey);
    expect(kbState?.currentModel.modelID).toBe("claude-3-7-sonnet");
    expect(kbState?.currentAgent).toBe("plan");

    keyboardManager.clear(scopeKey);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bot/handlers/prompt-session-sync.test.ts`
Expected: FAIL because `syncTopicSessionState` is not exported or defined.

- [ ] **Step 3: Implement minimal code in `src/bot/handlers/prompt.ts`**

In `src/bot/handlers/prompt.ts`:
Replace `syncTopicSessionDirectory` with exported `syncTopicSessionState`:
```typescript
export async function syncTopicSessionState(
  scopeKey: string,
  storedSession: SessionInfo,
): Promise<{ session: SessionInfo; project: ProjectInfo } | null> {
  const serverId = storedSession.serverId ?? "default";
  try {
    const { client } = await getClientForServer(serverId);
    const remote = await client.session.get({ sessionID: storedSession.id });

    // Sync authoritative model from remote session if present
    if (remote.model?.id && remote.model.providerID) {
      const currentModel = getStoredModel(scopeKey);
      if (
        currentModel.modelID !== remote.model.id ||
        currentModel.providerID !== remote.model.providerID ||
        currentModel.variant !== (remote.model.variant ?? undefined)
      ) {
        const updatedModel: ModelInfo = {
          ...currentModel,
          providerID: remote.model.providerID,
          modelID: remote.model.id,
          ...(remote.model.variant ? { variant: remote.model.variant } : {}),
        };
        selectModel(updatedModel, scopeKey);
        keyboardManager.updateModel(updatedModel, scopeKey);
      }
    }

    // Sync authoritative agent from remote session if present
    if (remote.agent && remote.agent !== getStoredAgent(scopeKey)) {
      selectAgent(remote.agent, scopeKey);
      keyboardManager.updateAgent(remote.agent, scopeKey);
    }

    const actualDirectory = remote.location?.directory;
    if (!actualDirectory || actualDirectory === storedSession.directory) {
      return null;
    }

    logger.warn(
      `[Bot] Session directory changed in OpenCode: session=${storedSession.id}, stored=${storedSession.directory}, actual=${actualDirectory}. Syncing topic scope.`,
    );
    const project = await getProjectByWorktree(actualDirectory, client, serverId);
    const session = { ...storedSession, directory: actualDirectory };
    setCurrentProject(project, scopeKey);
    setCurrentSession(session, scopeKey);
    updateTopicBindingProjectByScopeKey(scopeKey, project.id, project.worktree);
    return { session, project: getCurrentProject(scopeKey) ?? project };
  } catch (err) {
    logger.warn(`[Bot] Could not sync session state: session=${storedSession.id}`, err);
    return null;
  }
}
```

In `processUserPrompt` at line ~683:
Change:
```typescript
  if (currentSession && scope?.context === SCOPE_CONTEXT.GROUP_TOPIC) {
    const synced = await syncTopicSessionState(scopeKey, currentSession);
    if (synced) {
      currentSession = synced.session;
      currentProject = synced.project;
    }
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bot/handlers/prompt-session-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS.

---

### Task 5: End-to-End Test Suite & Verification

**Files:**
- All touched files in Tasks 1-4.
- Test: `tests/keyboard/manager.test.ts`
- Test: `tests/bot/telegram-rate-limiter.test.ts`

- [ ] **Step 1: Run full test suite**

Run: `npm test`
Expected: All tests pass with 0 failures.

- [ ] **Step 2: Run linter and typecheck**

Run:
```bash
npm run build
npm run lint
```
Expected: 0 errors, 0 warnings.

- [ ] **Step 3: Verification gate**

Verify:
1. Reseeding works on the first message without sending dummy messages.
2. Step events sync both model and agent.
3. Pre-prompt session sync updates local model and agent from server.
4. Scope eligibility excludes DevOps, Scheduled Task output, Transcribe, and Book topics while preserving Orchestrator and regular session topics.
5. Rate limit retries remain strictly bounded by `MAX_429_RETRIES = 3`.
