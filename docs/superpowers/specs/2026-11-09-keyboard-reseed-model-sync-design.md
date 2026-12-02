# Assistant Response Reply Keyboard Reseed & Authoritative Model/Agent Sync Design

## 1. Problem Statement & Background

In Telegram forum topic session lanes (concrete incident: topic 7999), two related UI degradation issues were observed:
1. **Cross-client keyboard inconsistency:** One Telegram client (e.g. Telegram Desktop on desktop) displays the `ReplyKeyboardMarkup` button grid, while another client (e.g. mobile or web client) for the same user in the same topic does not display the keyboard at all.
2. **Stale model/agent indicator:** The model button label on the reply keyboard remained stale (e.g. showing an old model like `gpt-4o` or previous configuration) even though the session was executing with a different model in OpenCode (e.g. `argon` or selected in another client).

Prior release v0.48.2 introduced lazy hydration of `keyboardManager` from `settings.json`, added bounded retries for Telegram 429 errors, and synced model/agent on `model.selected` / `agent.selected` events. However, on current `main` (v0.54.0), users still experience lost keyboards across clients and stale model indicators.

---

## 2. Clarification & Correction of Prior Overclaims

Past documentation and discussions made assertions regarding undocumented Telegram client internal behavior (such as "Telegram removes reply keyboards after 10 messages of history" or "client history window scrolling drops keyboards"). These claims are unverified and undocumented.

This design is strictly grounded in **provable Telegram Bot API constraints and documented client mechanics**:

1. **`editMessageText` cannot attach or modify a `ReplyKeyboardMarkup`**:
   The Telegram Bot API specification restricts `reply_markup` on `editMessageText` (and `editMessageReplyMarkup`) strictly to `InlineKeyboardMarkup`. It is syntactically impossible for a bot to send or update a `ReplyKeyboardMarkup` via message edits.
2. **Divergent local client display & cache state**:
   Telegram clients (iOS, Android, macOS, Desktop, Web) maintain their own independent local UI caches and message view states. If a user logs into a new device, restarts a client, clears cache, or switches between devices, the local client UI state may not have active reply keyboard buttons rendered for a given chat or thread.
3. **Bot API cannot inspect client keyboard visibility**:
   The Telegram Bot API provides zero methods to inspect what a user's client currently renders (there is no `getChatKeyboard` or visibility probe). A bot cannot know whether a user's client currently displays the keyboard.
4. **Impact on Streaming Responses**:
   OpenCode assistant responses stream tokens in real-time. The first chunk creates a Telegram message (`sendMessage`), and all subsequent tokens update that message via `editMessageText`. When the assistant finishes, if the response fits within a single Telegram message (which constitutes the vast majority of answers), `liveStream.finalizeCurrentMessage` completes the response **in-place** via `editMessageText`.
   Because the initial `sendMessage` suppressed the keyboard (`includeKeyboard = false`), and because edits cannot attach reply keyboards, **an entire assistant response produces zero `sendMessage` calls with `ReplyKeyboardMarkup`**.
   If a client was not already displaying the keyboard, no subsequent assistant answer will ever restore it unless an explicit `sendMessage` carrying `ReplyKeyboardMarkup` is dispatched.

---

## 3. Code Audit of Current Main (`v0.54.0`)

An audit of the codebase at commit `20a8478` (`main` / v0.54.0) identifies four concrete defects:

### Bug 1: Initial LiveStream Send Suppresses Reply Keyboard
- **Location:** `src/bot/streaming/live-stream.ts:848` and `src/bot/streaming/live-stream.ts:907`
  ```typescript
  // Line 848:
  const messageId = await this.sendText(this.callbackSessionRoute(sessionRoute), text, "raw", false);
  // Line 907:
  const messageId = await this.sendText(this.callbackSessionRoute(sessionRoute), prefixText, "raw", false);
  ```
- **Consequence:** When `state.messageId === null` (the first chunk of the assistant response), `sendText` explicitly sets the 4th argument `includeKeyboard = false`.
- **Location:** `src/bot/index.ts:890-917`
  ```typescript
  if (formattedParts.length === 1) {
    const finalizedInPlace = await liveStream.finalizeCurrentMessage(route, { ... });
    if (finalizedInPlace) {
      // ...
      assistantRunState.finishRun(route, "final_delivery_in_place");
      return;
    }
  }
  ```
- **Consequence:** For single-message responses, `finalizeCurrentMessage` edits the initial message via `editRenderedPart`. As documented in `src/bot/index.ts:1180`, `_includeKeyboard` is ignored during edits because `editMessageText` cannot accept reply markup. The response returns immediately at line 915. No `sendMessage` with `ReplyKeyboardMarkup` is ever sent during the response lifecycle.

### Bug 2: `session.step.started` Events Do Not Sync Keyboard or Settings
- **Location:** `src/bot/index.ts:1452-1459`
  ```typescript
  case "step.started":
    assistantRunState.observeStepStarted(route, {
      sessionId,
      modelID: observation.modelID,
      providerID: observation.providerID,
    });
    assistantRunState.setObservedAgent(route, observation.agent, sessionId);
    break;
  ```
- **Location:** `src/summary/aggregator.ts:820-826`
  `handleV2StepStarted` receives OpenCode V2 `session.step.started` carrying `agent` and `model: { id, providerID }`.
- **Consequence:** `step.started` only records metadata into `assistantRunState` for the message footer. It **never** calls `keyboardManager.updateModel`, `keyboardManager.updateAgent`, `selectModel`, or `selectAgent`. OpenCode V2 does not always fire separate `session.model.selected` events during execution. If OpenCode executes with a fallback model, an inherited model, or an externally selected model, the bot's reply keyboard and local settings remain completely unaware and display stale labels.

### Bug 3: Stale Local Settings Overwrite Remote Session Model/Agent Before Prompt
- **Location:** `src/bot/handlers/prompt.ts:257-275`
  `createPromptRequestOptions` populates `promptOptions.model` from `storedModel = getStoredModel(scopeKey)` and `promptOptions.agent = getStoredAgent(scopeKey)` stored in `settings.json`.
- **Location:** `src/bot/handlers/prompt.ts:574-599` (`syncTopicSessionDirectory`)
  Before prompting, `syncTopicSessionDirectory` calls `client.session.get({ sessionID })`, but only inspects `location?.directory`. It completely ignores `session.model` and `session.agent`.
- **Location:** `src/bot/handlers/prompt.ts:381-388` and `src/opencode/session/selection.ts:32-52`
  ```typescript
  await applySessionSelection(client, promptInput.sessionID, {
    agent,
    providerID: model?.providerID,
    modelID: model?.modelID,
    variant,
  });
  ```
- **Consequence:** If a user or another client switched the model in OpenCode (e.g. in the Web UI or CLI) to a new model, `client.session.get` on the server knows the authoritative model. However, because `syncTopicSessionDirectory` does not sync the model back to the bot, `storedModel` remains stale. `applySessionSelection` detects a mismatch between `session.model` and `storedModel`, assumes the bot's stale stored model was an explicit choice, and forces `client.session.switchModel` back to the stale model!

### Bug 4: Utility Topics Improperly Initialized or Missing Eligibility Enforcement
- **Location:** `src/transcribe/topic.ts:104-109`
  ```typescript
  keyboardManager.initialize(api, chatId, scopeKey);
  // ...
  reply_markup: keyboardManager.getKeyboard(scopeKey),
  ```
- **Location:** `src/bot/commands/whisper-book.ts:93`
  ```typescript
  keyboardManager.initialize(ctx.api, ctx.chat.id, topicScopeKey);
  ```
- **Consequence:** Transcribe and Book utility topics were explicitly initializing `keyboardManager` and attaching keyboards. There is no centralized check restricting Reply Keyboards to regular session topics and Orchestrator.

---

## 4. Target Design & Architecture

### A. Reseed ReplyKeyboardMarkup on Existing Initial Send
To ensure any client (freshly opened, cache-cleared, or existing) displays the current Reply Keyboard without cluttering the chat with extra messages:
1. When `LiveStream.flushSessionState` sends the **initial streaming message** (`state.messageId === null`):
   Pass `includeKeyboard: true` to `this.sendText(...)` when the scope is eligible for reply keyboard.
2. In `sendSessionTextMessage` (`src/bot/index.ts:1014-1025`):
   When `includeKeyboard === true` and the scope is eligible, attach `reply_markup: keyboardManager.getKeyboard(target.scopeKey)`.
3. In non-streaming or multi-part completion flows (`deliverAssistantCompletion` lines 931-935):
   Continue attaching `reply_markup: keyboardManager.getKeyboard(target.scopeKey)` on the final message part.
4. **Constraint:** Zero additional messages are sent. Reseeding happens exclusively on existing message dispatches.

### B. Authoritative Model & Agent Synchronization
Model and agent state must have a single source of truth: the OpenCode server session.
1. **Pre-prompt remote session sync:**
   In `src/bot/handlers/prompt.ts`, extend the pre-prompt topic session preparation (`syncTopicSessionState`, generalising `syncTopicSessionDirectory`):
   - When fetching `const remote = await client.session.get({ sessionID })`:
   - Inspect `remote.model`: if `remote.model?.id` and `remote.model?.providerID` are present, update `settingsManager` (`selectModel`) and `keyboardManager.updateModel({ providerID: remote.model.providerID, modelID: remote.model.id, variant: remote.model.variant }, scopeKey)`.
   - Inspect `remote.agent`: if `remote.agent` is present, update `settingsManager` (`selectAgent`) and `keyboardManager.updateAgent(remote.agent, scopeKey)`.
   - Ensure `createPromptRequestOptions` receives these freshly synchronized models and agents, preventing `applySessionSelection` from reverting external changes.
2. **OpenCode SSE step events sync:**
   In `src/bot/index.ts`, update `summaryAggregator.setOnMetadataObservation`:
   - Under `case "step.started":`:
     When `sessionId === route.sessionId`:
     Extract `observation.modelID`, `observation.providerID`, and `observation.agent`.
     Update `settingsManager` via `selectModel` and `selectAgent`.
     Update `keyboardManager` via `keyboardManager.updateModel` and `keyboardManager.updateAgent`.
   - Under `case "model.selected":` and `case "agent.selected":` (already present):
     Retain and verify synchronization.

### C. Strict Topic Scope Policy Enforcement
Define clear, centralized keyboard eligibility:
1. **Eligible scopes:**
   - **Orchestrator Topic:** Identified by `getOrchestratorSettings().threadId === threadId` in the bot's supergroup.
   - **Regular Session Topics:** Supergroup forum topics (`SCOPE_CONTEXT.GROUP_TOPIC`) bound to an OpenCode session, excluding all utility topics.
   - **Group General:** (`SCOPE_CONTEXT.GROUP_GENERAL`) uses the general control plane keyboard.
   - **Direct Messages:** (`SCOPE_CONTEXT.DM`) uses the DM keyboard.
2. **Ineligible Utility Topics (NEVER receive Reply Keyboard):**
   - **DevOps Topic:** `devops.chatId === chatId && devops.threadId === threadId`.
   - **Scheduled Task Output Topics:** `getScheduledTaskTopicByChatAndThread(chatId, threadId) != null`.
   - **Transcribe Topic:** `transcribe.chatId === chatId && transcribe.threadId === threadId`.
   - **Book Topic:** `getBookByThread(chatId, threadId) != null`.
3. **Enforcement:**
   - Add helper `isScopeEligibleForReplyKeyboard(scopeKey: string): boolean`.
   - In `keyboardManager.getKeyboard(scopeKey)` and `keyboardManager.isInitialized(scopeKey)`:
     If `!isScopeEligibleForReplyKeyboard(scopeKey)`, immediately return `undefined` / `false`.
   - Remove `keyboardManager.initialize(...)` and keyboard attachments from `src/transcribe/topic.ts` and `src/bot/commands/whisper-book.ts`.

### D. Rate Limiting & Bounded Error Handling
- Use the existing `TelegramRateLimiter` queue (`MAX_429_RETRIES = 3`) for message sending.
- Do not introduce redundant or nested retry loops around calls routed through the limiter.
- For immediate direct bot replies (e.g. `/model`, `/agent`, `/variant` menu callbacks), use `replyWithBoundedRetry` (capped at 3 retries with exponential/retry-after backoff).
- If sending the initial streaming message fails with 429:
  The rate limiter handles the retry backoff safely; if rate limiting persists beyond 3 retries, the job fails gracefully, logged via existing error channels without crashing the bot or leaving an orphaned loop.

---

## 5. Acceptance Criteria

1. **Reply Keyboard Reseeding on First Message:**
   - In any eligible session topic or orchestrator topic, when an assistant response begins streaming, the first message created via `sendMessage` includes `reply_markup: ReplyKeyboardMarkup`.
   - No additional or separate "keyboard refresh" message is sent to Telegram.
   - When the response fits in a single message and finishes in-place via `editMessageText`, the client still retains the keyboard attached to the first message.
2. **OpenCode SSE Model & Agent Sync:**
   - When a session executes with a different model or agent, the `session.step.started` event immediately updates `keyboardManager` and `settingsManager` for the root session.
   - The updated model/agent is reflected on the next reseed without requiring manual bot interaction.
3. **Pre-prompt Authoritative Session Sync:**
   - If a session's model or agent was modified outside Telegram (e.g. via OpenCode Web UI or CLI), sending a prompt in that topic syncs the server's session state before building prompt options.
   - `applySessionSelection` does not overwrite the remote model with stale local settings.
   - The reply keyboard updates to reflect the remote model.
4. **Scope Exclusions:**
   - DevOps topics, Scheduled Task output topics, Transcribe topics, and Book topics never receive a `ReplyKeyboardMarkup`.
   - `isScopeEligibleForReplyKeyboard` returns `false` for all four utility topic types.
   - Orchestrator topic and regular session topics continue to receive their respective keyboards.
5. **No Infinite 429 Loops:**
   - All message dispatches respect `MAX_429_RETRIES = 3`. No nested retry loops multiply delay times.
6. **Code Quality:**
   - `npm run build`, `npm run lint`, and `npm test` all pass with 0 errors.

---

## 6. Non-Goals

- No workarounds targeting private, unexposed Telegram client database/caching APIs.
- No dummy/empty notification messages sent solely to trigger a keyboard update.
- No changes to DevOps alert formats, inline button controls, or scheduled task execution logic.
