# Assistant Response Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Attach a reliable, compact two-line metadata footer to every completed assistant response, including separate root/subagent token and cache usage.

**Architecture:** Extend `AssistantRunState` into a route-scoped run accumulator fed by typed summary-aggregator events. Centralize run startup for every prompt/command producer, then render one provider-free footer at final delivery and clear state on every terminal path.

**Tech Stack:** TypeScript 5, Node.js 20+, `@opencode/client` V2 events, grammY, Vitest.

## Global Constraints

- Footer output is exactly two lines and contains no spaces around separators.
- Never display provider IDs.
- Never display the words `Main`, `Subagents`, `input`, `output`, `reasoning`, or `cache`.
- `Σ = input + output + reasoning`; cache reads/writes are separate and excluded.
- Root and descendant-session usage are separate.
- No database reads and no new dependency.
- Footer maximum is 700 characters with deterministic model truncation.
- Do not change package versions or changelog on the feature branch.

---

### Task 1: Run metrics state and formatter

**Files:**
- Modify: `src/bot/assistant-run-state.ts`
- Modify: `src/bot/utils/assistant-run-footer.ts`
- Modify: `tests/bot/assistant-run-state.test.ts`
- Modify: `tests/bot/utils/assistant-run-footer.test.ts`

**Interfaces:**
- Produces: `AssistantRunTokens`, `AssistantRunObservation`, `assistantRunState.observeStepStarted(...)`, `observeStepEnded(...)`, `observeChildSession(...)`, and `formatAssistantRunFooter(run, finishedAt)`.
- Consumes: existing `SessionRoute`, configured run fields, and V2 token values normalized by the aggregator.

- [ ] **Step 1: Add failing state tests**

Cover distinct event-ID deduplication, root/child separation, distinct descendant count, observed-model ordering without providers, model fallback, late events after finish, and replacement of a stale run.

- [ ] **Step 2: Run focused state tests**

Run: `npm test -- tests/bot/assistant-run-state.test.ts`

Expected: FAIL because observation methods and accumulated fields do not exist.

- [ ] **Step 3: Implement minimal accumulator**

Use additive numeric fields `{ input, output, reasoning, cacheRead, cacheWrite }`, `Set<string>` for processed event IDs/descendant IDs, and ordered arrays plus membership sets for model IDs. Keep all mutations inside `AssistantRunState`; return defensive snapshots from `getRun`/`finishRun`.

- [ ] **Step 4: Add failing exact formatter tests**

Assert these shapes exactly:

```text
🛠Build·🤖gpt-5.6-sol·🕒42.1s
👤Σ12.5k(📥9.1k·📤2.9k·🧠500)·♻️38.2k↓/0↑
```

```text
🛠Build·🤖gpt-5.6-sol·🕒42.1s
👤Σ12.5k(📥9.1k·📤2.9k·🧠500)·♻️38.2k↓/0↑·🧩3🤖gpt-6-luna·Σ18.7k(📥13.4k·📤4.9k·🧠400)·♻️52.1k↓/1.2k↑
```

Also assert no provider ID/forbidden word, no spaces, omitted unknown metrics, compact number boundaries, normalized names, and `+N` model truncation under 700 characters.

- [ ] **Step 5: Implement pure formatter**

Add focused helpers for compact numbers, normalized display identifiers, token segments, and budgeted model lists. Preserve the first line even if no token event exists; the second line must still be emitted as a compact `👤—` unknown-metrics marker so output remains exactly two lines without pretending zero usage.

- [ ] **Step 6: Run focused tests**

Run: `npm test -- tests/bot/assistant-run-state.test.ts tests/bot/utils/assistant-run-footer.test.ts`

Expected: PASS.

---

### Task 2: Typed V2 metadata event bridge

**Files:**
- Modify: `src/summary/aggregator.ts`
- Modify: `tests/summary/aggregator.test.ts`

**Interfaces:**
- Produces: a metadata callback carrying discriminated observations for step start, step end, child creation, agent selection, and model selection, plus root `SessionRoute` resolution.
- Consumes: installed V2 event fields: top-level `id`; `data.sessionID`, `assistantMessageID`, `agent`, `model`; token/cache fields; `session.created.parentID`.

- [ ] **Step 1: Add failing aggregator tests**

Construct typed fixtures for `session.step.started`, `session.step.ended`, `session.agent.selected`, `session.model.selected`, and child `session.created`. Assert child events resolve to the tracked root route, event IDs are preserved, provider IDs stay internal, and current pinned-token callback behavior remains unchanged for root steps.

- [ ] **Step 2: Run focused aggregator tests**

Run: `npm test -- tests/summary/aggregator.test.ts`

Expected: FAIL because these event types/callbacks are not wired.

- [ ] **Step 3: Implement the bridge**

Extend `AggregatorEventType`, `isAggregatorEvent`, and `processAggregatorEvent`. Add one callback setter and small handlers that emit observations without formatting. Do not call `ensureV2AssistantMessage` for child step accounting; child token events must be accepted when `isTrackedChildSession(sessionID)` is true. Preserve existing root `onTokensCallback` behavior.

- [ ] **Step 4: Run focused aggregator tests**

Run: `npm test -- tests/summary/aggregator.test.ts`

Expected: PASS.

---

### Task 3: Connect metadata and terminal cleanup

**Files:**
- Modify: `src/bot/index.ts`
- Modify: `src/bot/session-output-coordinator.ts` only if a committed-without-text signal is needed
- Modify: `tests/bot/index.routing.test.ts`
- Modify: `tests/bot/session-output-coordinator.test.ts`

**Interfaces:**
- Consumes: Task 1 run-state observation methods and Task 2 metadata callback.
- Produces: final-delivery footer attachment and complete lifecycle cleanup.

- [ ] **Step 1: Add failing integration tests**

Test metadata callback routing for root and descendants, exact footer attachment, empty completion cleanup, idle-without-completion cleanup, error/interruption cleanup, successful finish, and no stale footer on the next response. Verify long responses leave the footer only on the last rendered chunk and remain within Telegram limits.

- [ ] **Step 2: Run focused bot tests**

Run: `npm test -- tests/bot/index.routing.test.ts tests/bot/session-output-coordinator.test.ts`

Expected: FAIL on missing callback wiring and cleanup.

- [ ] **Step 3: Wire observations and cleanup**

Register the aggregator metadata callback beside `setOnTokens`, resolve the root route, and call the matching run-state observation method. Capture the footer snapshot before rendering. Clear a run for empty committed delivery and terminal errors/interruption; finish it only after Telegram delivery succeeds. Do not include the footer text in TTS input.

- [ ] **Step 4: Run focused bot tests**

Run: `npm test -- tests/bot/index.routing.test.ts tests/bot/session-output-coordinator.test.ts`

Expected: PASS.

---

### Task 4: Start tracking for every response-producing path

**Files:**
- Create: `src/bot/assistant-run-dispatch.ts`
- Modify: `src/bot/handlers/prompt.ts`
- Modify: `src/bot/commands/new.ts`
- Modify: `src/bot/commands/goal.ts`
- Modify: `src/bot/commands/commands.ts`
- Modify: `src/scheduled-task/executor.ts`
- Modify: `src/orchestrator/manager.ts`
- Modify: corresponding tests under `tests/bot/handlers/`, `tests/bot/commands/`, `tests/scheduled-task/`, and `tests/orchestrator/`

**Interfaces:**
- Produces: `startAssistantRun(route, { agent, model, startedAt? })` and `clearAssistantRun(route, reason)` thin shared helpers.
- Consumes: Task 1 state API and each caller's existing selected agent/model/session route.

- [ ] **Step 1: Add failing caller tests**

For each direct `session.prompt`/`session.command` path, assert tracking starts immediately before dispatch with the scoped server/session route and selected model/agent, and clears when dispatch rejects.

- [ ] **Step 2: Run caller tests**

Run: `npm test -- tests/bot/handlers/prompt.test.ts tests/bot/commands/new.test.ts tests/bot/commands/goal.test.ts tests/bot/commands/commands.test.ts tests/scheduled-task/executor.test.ts tests/orchestrator/manager.test.ts`

Expected: FAIL for all paths that currently bypass `AssistantRunState`.

- [ ] **Step 3: Implement shared dispatch helpers and update callers**

Replace the inline normal-prompt `startRun` call with the helper. Add equivalent scoped starts/clears to `/new`, `/goal`, `/commands`, scheduled execution, and orchestrator prompting. For scheduled tasks that return their result through a separate delivery path, only retain tracking if that result is delivered through the bot's normal completion pipeline; otherwise format its returned result at its own delivery boundary using the same state/formatter.

- [ ] **Step 4: Run caller tests**

Run the same command as Step 2.

Expected: PASS.

---

### Task 5: Product documentation and full verification

**Files:**
- Modify: `PRODUCT.md`
- Verify: all changed source/test/spec/plan files

**Interfaces:**
- Consumes: completed Tasks 1-4.
- Produces: documented behavior and release-ready branch commit.

- [ ] **Step 1: Document the completed footer behavior**

Add a checked result-delivery feature stating that every completed assistant response gets a compact two-line provider-free footer with agent, actual models, elapsed time, separate root/subagent token/cache totals, and subagent count.

- [ ] **Step 2: Run formatting and static checks**

Run: `npm run build && npm run lint`

Expected: both exit 0.

- [ ] **Step 3: Run the full test suite**

Run: `npm test`

Expected: all tests pass.

- [ ] **Step 4: Inspect the final diff**

Run: `git status --short && git diff --check && git diff --stat`

Expected: only task-owned files are modified; `git diff --check` is clean; package versions and changelog are unchanged.

- [ ] **Step 5: Commit the verified branch**

```bash
git add docs/superpowers/specs/2026-10-23-assistant-response-metadata-design.md \
  docs/superpowers/plans/2026-10-23-assistant-response-metadata.md \
  PRODUCT.md src tests
git commit -m "feat(bot): add complete response metadata footer"
```

Expected: one conventional feature commit on `fix/assistant-response-metadata`; release/versioning remains for locked integration into `main`.
