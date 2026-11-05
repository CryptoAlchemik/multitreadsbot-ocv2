# Topic Reply Keyboard Lifecycle & Rate Limit Reliability Design

## Goal

Ensure reliable Reply Keyboard lifecycle management across bot restarts, topic creation, model/agent switching, and Telegram rate limiting (429):
1. Restore topic Reply Keyboard state seamlessly across bot restarts by lazy hydrating `keyboardManager` from `settings.json`.
2. Ensure model, agent, and variant selection confirmation messages (with reply markup) are delivered reliably using bounded retry on Telegram 429 errors.
3. Automatically initialize and attach the Reply Keyboard when the Orchestrator topic and its session are created, while keeping DevOps and task topics keyboard-free per explicit user policy ("клава нужно только в топике оркестаратора").
4. Synchronize `keyboardManager` state dynamically when OpenCode SSE events report `session.model.selected` and `session.agent.selected` in the root session.
5. Bound retries on 429 rate limits across `TelegramRateLimiter` and bot message senders to prevent infinite loops and queue hangs.

---

## 1. Keyboard State Restoration After Restarts

### Problem
`keyboardManager` maintains its active keyboard state in an in-memory `Map<string, KeyboardState>`. When the bot process restarts, this map is initialized empty. Consequently:
- `keyboardManager.isInitialized(scopeKey)` returns `false` for existing forum topics and groups.
- Assistant final responses, completions, and session status messages check `keyboardManager.isInitialized(scopeKey)` and omit `reply_markup` because it returns `false`.
- Calling `keyboardManager.getKeyboard(scopeKey)` returns `undefined`.

### Solution
1. Introduce a helper in `src/settings/manager.ts`, `hasScopeSettings(scopeKey: string): boolean`, which verifies if a scope is persisted in `settings.json` (either as a topic binding via `findTopicSessionBindingByScopeKey`, an active orchestrator topic, or having scoped session, project, agent, model, or pinned message settings).
2. Enhance `keyboardManager.isInitialized(scopeKey)` to lazily hydrate state:
   - If `stateByScope.has(scopeKey)`, return `true`.
   - If not in memory but `hasScopeSettings(scopeKey)` is true:
     - Call `this.getOrCreateState(scopeKey)` to populate the state from persisted model (`getStoredModel(scopeKey)`) and agent (`getStoredAgent(scopeKey)`).
     - Return `true`.
   - Otherwise, return `false`.
3. Enhance `keyboardManager.getKeyboard(scopeKey)` to check `this.isInitialized(scopeKey)` before rendering, so that requesting a keyboard for an uninitialized in-memory scope with stored settings lazily hydrates and returns the valid `ReplyKeyboardMarkup`.
4. Expose `getOrCreateState(scopeKey)` as public (or call via `getState`/`isInitialized`) to ensure consistent state resolution.

---

## 2. Model, Agent, and Variant Selection Reliability (Bounded 429 Retry)

### Problem
In `src/bot/handlers/model.ts`, `src/bot/handlers/agent.ts`, and `src/bot/handlers/variant.ts`:
When a user selects a model, agent, or variant via an inline menu:
1. `ctx.answerCallbackQuery(...)` is acknowledged.
2. `ctx.reply(t("...changed_message"), { reply_markup: keyboard, ... })` is sent.
3. `ctx.deleteMessage()` cleans up the inline menu.
If Telegram rejects `ctx.reply(...)` with `429 Too Many Requests`, an unhandled error is thrown, caught by the generic catch block, and the reply message containing the updated `reply_markup` is dropped. The user's Reply Keyboard remains stuck on the previous model, agent, or variant.

### Solution
1. Provide a reusable sending utility `replyWithBoundedRetry(ctx, text, options, maxRetries = 3)` or `sendWithBoundedRetry`:
   - Catches errors during message send.
   - Extracts retry delay using `getTelegramRetryAfterMs(error)`.
   - If 429 and attempt count <= `maxRetries`, sleeps for `retryAfterMs + 100` and retries.
   - If attempts exceed `maxRetries` or the error is not a rate limit, rethrows the error.
2. Update `model.ts`, `agent.ts`, and `variant.ts` selection completion paths to use bounded retry when sending the confirmation message with the updated Reply Keyboard.

---

## 3. Orchestrator Topic Keyboard Lifecycle

### Problem
When the orchestrator topic and its session are created in `src/orchestrator/manager.ts` (`createSessionIfNeeded`), `keyboardManager` is not initialized for the orchestrator scope (`chatId:threadId`), and no Reply Keyboard is attached in the topic.
DevOps and Task topics do not use reply keyboards. User policy states: "клава нужно только в топике оркестаратора".

### Solution
1. In `src/orchestrator/manager.ts` (`createSessionIfNeeded`), upon session creation and topic binding:
   - Call `keyboardManager.initialize(this.api as unknown as Api, this.chatId, scopeKey)`.
   - Send an introductory/ready message to the orchestrator thread:
     ```typescript
     await this.api.sendMessage(this.chatId, t("orchestrator.topic_ready"), {
       ...getThreadSendOptions(threadId),
       reply_markup: keyboardManager.getKeyboard(scopeKey),
     });
     ```
   - Add localized string `orchestrator.topic_ready` in `src/i18n/en.ts` and `src/i18n/ru.ts`.
2. Do NOT add Reply Keyboards to DevOps topic creation (`src/devops/topic-manager.ts`) or Scheduled Task topics (`src/bot/commands/task.ts`).
3. Because orchestrator thread ID and session are stored in `settings.json`, subsequent restarts will automatically lazy-hydrate the orchestrator keyboard per Section 1.

---

## 4. OpenCode SSE Model and Agent Selection Synchronization

### Problem
OpenCode V2 SSE emits `session.model.selected` and `session.agent.selected` events during turns.
`summaryAggregator` forwards these as metadata observations (`type: "model.selected"`, `type: "agent.selected"`).
Currently, `src/bot/index.ts` only passes these to `assistantRunState` for footer rendering.
`keyboardManager` is never notified, leaving its internal state and `settings.json` out of sync with the actual model or agent chosen by OpenCode. When the assistant turn finishes and sends the final message with `reply_markup`, the keyboard still displays the old model or agent.

### Solution
In `src/bot/index.ts`, handle metadata observations for root sessions (`sessionId === route.sessionId`):
1. On `model.selected`:
   - Resolve target scope from route (`getTargetBySessionRoute(route)`).
   - If `target?.scopeKey`:
     - Update model in `settingsManager` via `selectModel` / `setCurrentModel`.
     - Update `keyboardManager.updateModel({ ...storedModel, providerID: observation.providerID, modelID: observation.modelID }, target.scopeKey)`.
2. On `agent.selected`:
   - Resolve target scope from route.
   - If `target?.scopeKey`:
     - Update agent in `settingsManager` via `selectAgent` / `setCurrentAgent`.
     - Update `keyboardManager.updateAgent(observation.agent, target.scopeKey)`.

---

## 5. Bounded 429 Retries in Rate Limiter and Message Senders

### Problem
1. In `src/bot/telegram-rate-limiter.ts`:
   - `executeWithRetryAfter`: uses `while (true)` with no limit on retries.
   - `QueueJob`: `executeJob` catches 429, sets `job.notBefore = Date.now() + delayMs`, and returns `"retry"`. The job has no retry counter. If Telegram persistently returns 429, the job is requeued infinitely, blocking the queue for that chat/scope and never completing or rejecting.
2. In `src/bot/index.ts`:
   - Final message chunk sending (`sendBotRenderedPart`) uses `while (true)` on 429 without an attempt limit.
   - Document upload (`sendSessionDocumentFile`) uses `while (true)` on 429 without an attempt limit.

### Solution
1. Define constant `MAX_429_RETRIES = 3` (or 5) in `src/bot/telegram-rate-limiter.ts`.
2. In `executeWithRetryAfter`:
   - Count attempts. If attempt count exceeds `MAX_429_RETRIES`, rethrow the 429 error.
3. In `QueueJob`:
   - Track `retries: number`.
   - In `executeJob`: if `(job.retries ?? 0) >= MAX_429_RETRIES`, reject all deferred promises with the 429 error and return `"done"` to drop the failing job from the queue rather than hanging forever.
4. In `src/bot/index.ts`:
   - Add maximum attempt counter (3 attempts) to `while (true)` loops around `sendBotRenderedPart` and `sendSessionDocumentFile`. If exceeded, rethrow so the error is properly logged and the pipeline finishes or aborts cleanly.
