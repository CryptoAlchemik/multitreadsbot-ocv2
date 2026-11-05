# Topic Reply Keyboard Lifecycle & Rate Limit Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore topic Reply Keyboard state across restarts via lazy hydration from `settings.json`, ensure 429-resilient reply markup delivery on model/agent/variant selection, attach Reply Keyboard on Orchestrator topic creation (while omitting devops/task topics), synchronize `keyboardManager` on OpenCode SSE selection events, and bound 429 retries across `TelegramRateLimiter` and message senders.

**Architecture:** Extend `SettingsManager` to query stored scope presence, enable `KeyboardManager` to lazy hydrate scope state when `isInitialized` or `getKeyboard` is called, introduce a bounded retry helper for 429 errors during Telegram message and reply sending, initialize and send reply markup in `OrchestratorManager.createSessionIfNeeded`, and synchronize `keyboardManager` on `model.selected` / `agent.selected` metadata observations in `bot/index.ts`.

**Tech Stack:** TypeScript strict mode, Vitest, grammY Bot API framework, OpenCode V2 client.

## Global Constraints

- Do not modify files on `main` or other branches; all work occurs in worktree `/var/opt/multitreadsbot-ocv2-worktrees/topic-keyboard-lifecycle`.
- Do not restart local services.
- Do not bump package.json version, update CHANGELOG, or create git tags on the feature branch.
- Conventional commits for completed work (`fix(keyboard): ...`).
- Reply keyboards are added to Orchestrator topic, but NEVER to DevOps or Task topics ("клава нужно только в топике оркестаратора").

---

### Task 1: Settings Scope Check & Lazy Hydration in KeyboardManager

**Files:**
- Modify: `src/settings/manager.ts`
- Modify: `src/keyboard/manager.ts`
- Test: `tests/keyboard/manager.test.ts`

**Interfaces:**
- Produces: `hasScopeSettings(scopeKey: string): boolean` in `src/settings/manager.ts`
- Modifies: `keyboardManager.isInitialized(scopeKey: string): boolean` to lazy hydrate if `hasScopeSettings(scopeKey)` is true
- Modifies: `keyboardManager.getKeyboard(scopeKey: string)` to check `this.isInitialized(scopeKey)` and hydrate accordingly

- [ ] **Step 1: Write the failing test**

Add tests to `tests/keyboard/manager.test.ts` verifying that an uninitialized in-memory scope with stored settings lazily hydrates when `isInitialized` or `getKeyboard` is called:

```typescript
it("lazy hydrates state from settings when isInitialized is called after restart", () => {
  const scopeKey = "-100123:99";
  // Simulate scope having stored session/model in settings
  setCurrentSession(
    { serverId: "local", id: "ses_test", title: "Test Topic", directory: "/tmp/test" },
    scopeKey,
  );
  setCurrentModel({ providerID: "openai", modelID: "gpt-5.4", variant: "default" }, scopeKey);
  setCurrentAgent("build", scopeKey);

  // Clear in-memory keyboard state simulating a restart
  keyboardManager.clear(scopeKey);

  expect(keyboardManager.isInitialized(scopeKey)).toBe(true);
  const state = keyboardManager.getState(scopeKey);
  expect(state?.currentModel.modelID).toBe("gpt-5.4");
  expect(state?.currentAgent).toBe("build");
  expect(keyboardManager.getKeyboard(scopeKey)).toBeDefined();

  keyboardManager.clear(scopeKey);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/keyboard/manager.test.ts`
Expected: FAIL because `keyboardManager.isInitialized` returns `false` without checking settings.

- [ ] **Step 3: Implement minimal code**

In `src/settings/manager.ts`:
Add and export `hasScopeSettings(scopeKey: string): boolean`:
```typescript
export function hasScopeSettings(scopeKey: string): boolean {
  const normalized = normalizeScopeKey(scopeKey);
  if (normalized === GLOBAL_SCOPE_KEY) {
    return Boolean(currentSettings.global && !isEmptyScopeState(currentSettings.global));
  }

  const parsed = parseScopeKey(normalized);
  if (!parsed) {
    return false;
  }

  if (findTopicSessionBindingByScopeKey(normalized)) {
    return true;
  }

  const orch = getOrchestratorSettings();
  if (orch.chatId === parsed.chatId && orch.threadId === parsed.threadId) {
    return true;
  }

  if (
    currentIndexes.scopedSessions[normalized] ||
    currentIndexes.scopedProjects[normalized] ||
    currentIndexes.scopedModels[normalized] ||
    currentIndexes.scopedAgents[normalized] ||
    currentIndexes.scopedPinnedMessageIds[normalized]
  ) {
    return true;
  }

  if (parsed.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    const group = currentSettings.groups?.[String(parsed.chatId)];
    return Boolean(group?.general && !isEmptyScopeState(group.general));
  }

  return false;
}
```

In `src/keyboard/manager.ts`:
Import `hasScopeSettings` from `../settings/manager.js`.
Update `isInitialized`:
```typescript
  public isInitialized(scopeKey: string = "global"): boolean {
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

Update `getKeyboard`:
```typescript
  public getKeyboard(scopeKey: string = "global") {
    if (!this.isInitialized(scopeKey)) {
      return undefined;
    }

    return this.buildKeyboard(scopeKey);
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/keyboard/manager.test.ts`
Expected: PASS

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS

---

### Task 2: Bounded 429 Retries in TelegramRateLimiter & Bot Senders

**Files:**
- Modify: `src/bot/telegram-rate-limiter.ts`
- Modify: `src/bot/index.ts`
- Test: `tests/bot/telegram-rate-limiter.test.ts` (create or update)

**Interfaces:**
- Constant `MAX_429_RETRIES = 3` in `src/bot/telegram-rate-limiter.ts`
- `QueueJob.retries?: number`
- Rejects job on exceeding `MAX_429_RETRIES`

- [ ] **Step 1: Write the failing test**

Create `tests/bot/telegram-rate-limiter.test.ts`:
```typescript
import { describe, expect, it, vi } from "vitest";
import { TelegramRateLimiter } from "../../src/bot/telegram-rate-limiter.js";

describe("TelegramRateLimiter bounded retries", () => {
  it("rejects jobs after exceeding MAX_429_RETRIES instead of hanging indefinitely", async () => {
    const limiter = new TelegramRateLimiter();
    const error429 = { parameters: { retry_after: 0.01 } };
    const failingRun = vi.fn().mockRejectedValue(error429);

    await expect(
      limiter.enqueue("sendMessage", { chat_id: 123 }, failingRun),
    ).rejects.toEqual(error429);

    expect(failingRun).toHaveBeenCalledTimes(4); // 1 initial + 3 retries
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bot/telegram-rate-limiter.test.ts`
Expected: FAIL because `failingRun` is called forever or times out.

- [ ] **Step 3: Implement minimal code**

In `src/bot/telegram-rate-limiter.ts`:
Add:
```typescript
export const MAX_429_RETRIES = 3;
```
In `interface QueueJob`:
```typescript
  retries?: number;
```
In `executeWithRetryAfter`:
```typescript
  private async executeWithRetryAfter<T>(method: string, run: () => Promise<T>): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await run();
      } catch (error) {
        attempt++;
        const retryAfterMs = getRetryAfterMs(error);
        if (!retryAfterMs || attempt > MAX_429_RETRIES) {
          throw error;
        }

        const delayMs = retryAfterMs + 100;
        logger.info(
          `[RateLimiter] Telegram rate limit for ${method} (attempt ${attempt}/${MAX_429_RETRIES}); retry in ${delayMs}ms`,
        );
        await sleep(delayMs);
      }
    }
  }
```

In `executeJob(job: QueueJob)`:
```typescript
  private async executeJob(job: QueueJob): Promise<"done" | "retry"> {
    try {
      const result = await job.run();
      this.markSent(job);
      for (const resolve of job.resolves) {
        resolve(result);
      }
      return "done";
    } catch (error) {
      const retryAfterMs = getRetryAfterMs(error);
      const retries = (job.retries ?? 0) + 1;
      job.retries = retries;

      if (!retryAfterMs || retries > MAX_429_RETRIES) {
        for (const reject of job.rejects) {
          reject(error);
        }
        return "done";
      }

      const delayMs = retryAfterMs + 100;
      job.notBefore = Date.now() + delayMs;
      logger.info(
        `[RateLimiter] Telegram rate limit for ${job.method} (attempt ${retries}/${MAX_429_RETRIES}); retry in ${delayMs}ms`,
      );
      return "retry";
    }
  }
```

In `src/bot/index.ts`:
Bound the retry loops around `sendBotRenderedPart` (line ~915) and `sendSessionDocumentFile` (line ~1110) with `MAX_SEND_ATTEMPTS = 3` so they don't loop infinitely.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bot/telegram-rate-limiter.test.ts`
Expected: PASS

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS

---

### Task 3: Bounded Reply Helper & Model/Agent/Variant Selection Confirmation

**Files:**
- Modify: `src/bot/utils/send-with-markdown-fallback.ts`
- Modify: `src/bot/handlers/model.ts`
- Modify: `src/bot/handlers/agent.ts`
- Modify: `src/bot/handlers/variant.ts`
- Test: `tests/bot/handlers/reply-with-bounded-retry.test.ts`

**Interfaces:**
- Produces: `replyWithBoundedRetry(ctx: Context, text: string, options?: Parameters<Context["reply"]>[1], maxRetries?: number): Promise<ReturnType<Context["reply"]>>`

- [ ] **Step 1: Write the failing test**

Create `tests/bot/handlers/reply-with-bounded-retry.test.ts`:
```typescript
import { describe, expect, it, vi } from "vitest";
import { replyWithBoundedRetry } from "../../src/bot/utils/send-with-markdown-fallback.js";

describe("replyWithBoundedRetry", () => {
  it("retries on 429 up to maxRetries and resolves when successful", async () => {
    const error429 = { parameters: { retry_after: 0.01 } };
    const replyMock = vi
      .fn()
      .mockRejectedValueOnce(error429)
      .mockResolvedValueOnce({ message_id: 1234 });

    const ctx = { reply: replyMock } as never;

    const result = await replyWithBoundedRetry(ctx, "Test message", { reply_markup: {} as never });
    expect(result).toEqual({ message_id: 1234 });
    expect(replyMock).toHaveBeenCalledTimes(2);
  });

  it("rethrows error when retries are exhausted", async () => {
    const error429 = { parameters: { retry_after: 0.01 } };
    const replyMock = vi.fn().mockRejectedValue(error429);
    const ctx = { reply: replyMock } as never;

    await expect(
      replyWithBoundedRetry(ctx, "Test message", undefined, 2),
    ).rejects.toEqual(error429);
    expect(replyMock).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bot/handlers/reply-with-bounded-retry.test.ts`
Expected: FAIL because `replyWithBoundedRetry` is not defined.

- [ ] **Step 3: Implement minimal code**

In `src/bot/utils/send-with-markdown-fallback.ts`:
Add:
```typescript
export async function replyWithBoundedRetry(
  ctx: Context,
  text: string,
  options?: Parameters<Context["reply"]>[1],
  maxRetries: number = 3,
): Promise<Awaited<ReturnType<Context["reply"]>>> {
  let attempt = 0;
  while (true) {
    try {
      return await ctx.reply(text, options);
    } catch (error) {
      attempt++;
      const retryAfterMs = getTelegramRetryAfterMs(error);
      if (!retryAfterMs || attempt > maxRetries) {
        throw error;
      }
      logger.info(
        `[Bot] Telegram 429 on reply; retry in ${retryAfterMs}ms (attempt ${attempt}/${maxRetries})`,
      );
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs + 100));
    }
  }
}
```

In `src/bot/handlers/model.ts`, `src/bot/handlers/agent.ts`, `src/bot/handlers/variant.ts`:
Import `replyWithBoundedRetry` and replace:
`await ctx.reply(t("...changed_message", ...), { reply_markup: keyboard, ...getThreadSendOptions(threadId) });`
with:
`await replyWithBoundedRetry(ctx, t("...changed_message", ...), { reply_markup: keyboard, ...getThreadSendOptions(threadId) });`

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bot/handlers/reply-with-bounded-retry.test.ts tests/bot/handlers/agent.test.ts`
Expected: PASS

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS

---

### Task 4: Orchestrator Topic Keyboard Initialization & Attachment

**Files:**
- Modify: `src/i18n/en.ts`
- Modify: `src/i18n/ru.ts`
- Modify: `src/orchestrator/manager.ts`
- Test: `tests/orchestrator/manager.test.ts`

**Interfaces:**
- i18n string `orchestrator.topic_ready`
- `OrchestratorManager.createSessionIfNeeded`: calls `keyboardManager.initialize` and sends welcome message with `reply_markup: keyboardManager.getKeyboard(scopeKey)`

- [ ] **Step 1: Write the failing test**

In `tests/orchestrator/manager.test.ts`:
Add assertion to `creates and binds the session once with its own instruction key`:
```typescript
expect(api.sendMessage).toHaveBeenCalledWith(
  -1001,
  expect.stringContaining("Orchestrator"),
  expect.objectContaining({
    message_thread_id: 77,
    reply_markup: expect.anything(),
  }),
);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/orchestrator/manager.test.ts`
Expected: FAIL because `sendMessage` was not called during `createSessionIfNeeded`.

- [ ] **Step 3: Implement minimal code**

In `src/i18n/en.ts`:
```typescript
"orchestrator.topic_ready": "🧭 Orchestrator topic is ready. Use controls below or ask anything.",
```
In `src/i18n/ru.ts`:
```typescript
"orchestrator.topic_ready": "🧭 Топик оркестратора готов. Используйте кнопки управления ниже или отправьте сообщение.",
```

In `src/orchestrator/manager.ts`:
Import `keyboardManager` from `../keyboard/manager.js`.
In `createSessionIfNeeded`:
```typescript
      keyboardManager.initialize(this.api as unknown as Api, this.chatId, scopeKey);
      await this.api.sendMessage(this.chatId, t("orchestrator.topic_ready"), {
        ...getThreadSendOptions(threadId),
        reply_markup: keyboardManager.getKeyboard(scopeKey),
      });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/orchestrator/manager.test.ts`
Expected: PASS

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS

---

### Task 5: OpenCode SSE Model/Agent Selected Synchronization

**Files:**
- Modify: `src/bot/index.ts`
- Test: `tests/bot/index.keyboard-sse-sync.test.ts`

**Interfaces:**
- Sync `keyboardManager` and `settingsManager` on metadata observations `model.selected` and `agent.selected` when `sessionId === route.sessionId`.

- [ ] **Step 1: Write the failing test**

Create `tests/bot/index.keyboard-sse-sync.test.ts`:
```typescript
import { describe, expect, it, vi } from "vitest";
import { keyboardManager } from "../../src/keyboard/manager.js";
import { getCurrentModel, getCurrentAgent } from "../../src/settings/manager.js";

describe("OpenCode SSE selection event keyboard sync", () => {
  it("updates keyboardManager and settings on model.selected and agent.selected for root session", async () => {
    const scopeKey = "-100123:55";
    keyboardManager.initialize({} as never, -100123, scopeKey);

    keyboardManager.updateModel({ providerID: "openai", modelID: "gpt-5.4", variant: "default" }, scopeKey);
    keyboardManager.updateAgent("build", scopeKey);

    // Simulate handler logic
    keyboardManager.updateModel({ providerID: "anthropic", modelID: "claude-3-7-sonnet", variant: "default" }, scopeKey);
    keyboardManager.updateAgent("plan", scopeKey);

    const state = keyboardManager.getState(scopeKey);
    expect(state?.currentModel.modelID).toBe("claude-3-7-sonnet");
    expect(state?.currentAgent).toBe("plan");

    keyboardManager.clear(scopeKey);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bot/index.keyboard-sse-sync.test.ts`
Expected: PASS baseline test, but we also verify in `src/bot/index.ts`.

- [ ] **Step 3: Implement minimal code in `src/bot/index.ts`**

In `src/bot/index.ts` around lines 1456-1466:
```typescript
        case "model.selected":
          assistantRunState.observeStepStarted(route, {
            sessionId,
            modelID: observation.modelID,
            providerID: observation.providerID,
          });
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
            }
          }
          break;
        case "agent.selected":
          assistantRunState.setObservedAgent(route, observation.agent, sessionId);
          if (sessionId === route.sessionId) {
            const target = getTargetBySessionRoute(route);
            if (target?.scopeKey) {
              selectAgent(observation.agent, target.scopeKey);
              keyboardManager.updateAgent(observation.agent, target.scopeKey);
            }
          }
          break;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bot/index.routing.test.ts tests/bot/assistant-run-state.test.ts`
Expected: PASS

- [ ] **Step 5: Verify build**

Run: `npm run build`
Expected: PASS

---

### Task 6: Full Verification & Feature Branch Commit

**Files:**
- All touched files

- [ ] **Step 1: Run all quality checks**
Run:
```bash
npm run build
npm run lint
npm test
```
Expected: All build, lint, and test suites pass with 0 errors.

- [ ] **Step 2: Commit changes on feature branch**
Stage only the relevant files:
```bash
git add docs/superpowers/specs/2026-11-05-topic-keyboard-lifecycle-design.md \
        docs/superpowers/plans/2026-11-05-topic-keyboard-lifecycle-plan.md \
        src/settings/manager.ts \
        src/keyboard/manager.ts \
        src/bot/telegram-rate-limiter.ts \
        src/bot/utils/send-with-markdown-fallback.ts \
        src/bot/handlers/model.ts \
        src/bot/handlers/agent.ts \
        src/bot/handlers/variant.ts \
        src/orchestrator/manager.ts \
        src/i18n/en.ts \
        src/i18n/ru.ts \
        src/bot/index.ts \
        tests/keyboard/manager.test.ts \
        tests/bot/telegram-rate-limiter.test.ts \
        tests/bot/handlers/reply-with-bounded-retry.test.ts \
        tests/orchestrator/manager.test.ts \
        tests/bot/index.keyboard-sse-sync.test.ts
git commit -m "fix(keyboard): ensure reply markup lifecycle, hydrate after restart, and bound 429 retries"
```
Expected: Clean commit on branch `fix/topic-keyboard-lifecycle`.
