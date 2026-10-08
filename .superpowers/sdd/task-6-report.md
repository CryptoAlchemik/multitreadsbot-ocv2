# Task 6 Report — Summary Aggregator V2 Events

## Scope

- Migrated `src/summary/aggregator.ts` to consume the `@opencode/client` 2.0.22 `V2Event` discriminated union.
- Replaced V1 `properties` fixtures in `tests/summary/aggregator.test.ts` with typed V2 `data` fixtures.

## Event semantics covered

- `session.text.delta` streams assistant text; `session.text.ended` delivers debounced final text.
- Routes stay isolated by `{ serverId, sessionId }`.
- `session.reasoning.delta` emits thinking once per assistant message.
- Tool input/called/success/failed events emit running/completed/error lifecycle updates.
- Execution failures, retry scheduling, idle, compaction, form, and permission events bridge to existing callbacks.
- Event filtering is exhaustive over the aggregator-owned V2 event variants; unknown V2 events are explicitly ignored.

## Verification

- Red phase: `npm test -- tests/summary/aggregator.test.ts` failed against the previous V1 handler implementation (six failing behavior tests).
- Green phase: `npm test -- tests/summary/aggregator.test.ts` passed: 6 tests.
- `npx eslint src/summary/aggregator.ts tests/summary/aggregator.test.ts --max-warnings=0` passed.
- `git diff --check` passed.
- Full `npm run build -- --pretty false` remains red outside Task 6 due to other pending V2 migration files; no `src/summary/aggregator.ts` diagnostic remains.

## Review follow-up

- Preserved every `form.created` field in the existing question bridge: field key, V2 type, title/description, options including values and descriptions, order, `multiple`, `custom`, and external URL.
- Routed `session.retry.scheduled` and `session.idle` callbacks with the non-default `SessionRoute`, keeping equal session IDs on distinct servers isolated.
- Restored V2 file mutation outputs from the real tool sequence (`session.tool.input.*`, `called`/`progress`, terminal events): completed `write`, `edit`, and `apply_patch` now emit file attachments and pinned file changes, while unrelated tools do not.
- Restored child-session terminal status for V2 idle and execution/step failure, and stop the root-session typing indicator on failure.
- Added typed handling for `session.tool.input.delta`, `session.tool.input.ended`, and `session.tool.progress`; terminal events now retain parsed ended input and progress metadata even when `called` was not received.

## Review follow-up verification

- Red phase: `npm test -- tests/summary/aggregator.test.ts` initially failed five new behavior tests (form data, route propagation, file outputs, child terminal/typing state, and missing-called tool sequence).
- Green phase: `npm test -- tests/summary/aggregator.test.ts` passed: 11 tests.
- `npx eslint src/summary/aggregator.ts src/question/types.ts tests/summary/aggregator.test.ts --max-warnings=0` passed.
- `npm run lint` passed.
- `git diff --check` passed.
- `npm run build -- --pretty false` remains blocked by unrelated pending V2 migration errors outside Task 6 (including `src/agent/manager.ts`, command handlers, pinned/session managers, and lingering V1 SDK imports); no diagnostic was emitted for the changed Task 6 files.

## Re-review follow-up

### Delivered

- Confirmed the real `@opencode/client@2.0.22` V2 declarations in `node_modules/@opencode/client/dist/promise/generated/types.d.ts`: `SessionFormReplyInput` requires `{ sessionID, formID, answer }`; answers are keyed by V2 form field key and support readonly string arrays.
- Marked all V2 `form.created` bridge questions with `protocol: "value"`; the existing question manager preserves field keys and option values.
- Replaced the V1 form-path call with `client.session.form.reply({ sessionID, formID, answer })`. Selected options submit V2 option values; multiselect submits a string array. Legacy questions without V2 form protocol retain their UI completion behavior but are not submitted to the V2 form endpoint.
- Kept the existing cancel behavior: it removes the active question UI and leaves the form/poll active for later interaction rather than falsely submitting or cancelling the server-side V2 form. No reject callback exists in this flow.
- Wired V2 `task` calls (including terminal fallback when `called` is absent) into existing subagent metadata enrichment.
- Added V2 `session.execution.interrupted` handling: root pending terminal UI work is cleared and typing is stopped; children receive terminal error status with the V2 interruption reason.
- Split multi-file `apply_patch` payloads into one attachment and pinned `FileChange` per `*** ... File:` section.
- Removed V2 tool-call state after terminal events and session clearing, including interruption.

### TDD evidence

- RED: `npm test -- tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts` failed with six expected regression failures: missing V2 value protocol, single-file patch output, task enrichment, interrupted typing cleanup, and V2 form reply invocation.
- GREEN: `npm test -- tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts` passed: 2 files, 26 tests.

### Final commands and results

- `npm test -- tests/summary/aggregator.test.ts tests/question/manager.test.ts tests/bot/handlers/question.test.ts` — passed: 3 files, 33 tests.
- `npx eslint src/summary/aggregator.ts src/question/manager.ts src/question/types.ts src/bot/handlers/question.ts tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts --max-warnings=0` — passed.
- `git diff --check` — passed.
- `npm run build -- --pretty false` — remains blocked by unrelated pre-existing V2 migration failures outside this Task 6 follow-up. Filtering the output for all changed Task 6 source files returned no diagnostics.

### Commits

- `e8fa4e8 fix(v2): complete form and terminal event handling`
- `416301f test(v2): cover terminal tool cleanup`

## Second re-review follow-up

- Retained task metadata when `session.tool.called` precedes the child `session.created`; the pending card is hydrated exactly once when that child arrives.
- Captured the immutable route on each V2 tool call so `clearSession(route)` only removes calls for that supplied route; execution failures now also discard pending V2 tool calls.
- Preserved V2 `required`, number, integer, and boolean field semantics through the question model. Boolean fields use explicit True/False selectors; numeric text is parsed before reply; invalid required values keep the form open and are not submitted.
- Confirmed `@opencode/client@2.0.22` `SessionFormReplyInput["answer"]` accepts `string | number | boolean | ReadonlyArray<string>` and use that exact type at the reply boundary.

### Verification

- RED: `npx vitest run tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts tests/question/manager.test.ts` — 4 expected failures before implementation (task ordering, failure cleanup, route cleanup, typed form reply).
- GREEN: `npx vitest run tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts tests/question/manager.test.ts` — passed: 3 files, 38 tests.
- `npm run lint -- --no-ignore src/summary/aggregator.ts src/question/types.ts src/bot/handlers/question.ts` — passed.
- `git diff --check` — passed.
- `npm run build` remains blocked by unrelated pre-existing V2 migration diagnostics outside these Task 6 files (including lingering `@opencode-ai/sdk/v2` imports and V1-shaped calls).

## Final review follow-up

### Delivered

- `clearSession(route)` now recursively collects the cleared root and all tracked descendants by route key, then clears their route-isolated stream/message/timer/type/tool state. Terminal events for a cleared child or grandchild cannot recreate V2 tool output; same session IDs on another server remain tracked.
- V2 multiselect no longer exposes a custom-answer action, including when the server declares `custom: true`; only selected protocol option values are submitted.
- V2 `external` fields advance automatically as informational UI entries and are excluded from `session.form.reply`, so they never block later answerable fields.
- Preserved supported V2 string `format` declarations (`email`, `uri`, `date`, `date-time`) through the bridge and validate them at answer parsing. V2 patterns are compiled safely in the bridge; invalid patterns retain correction state rather than throwing in a Telegram handler.

### TDD and verification

- RED: `npx vitest run tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts` — 4 expected failures before the minimal fixes (recursive cleanup, multiselect custom action, external field progression, V2 format/pattern bridge).
- GREEN: `npx vitest run tests/summary/aggregator.test.ts tests/question/manager.test.ts tests/bot/handlers/question.test.ts` — passed: 3 files, 47 tests.
- `npx eslint src/summary/aggregator.ts src/question/manager.ts src/question/types.ts src/bot/handlers/question.ts tests/summary/aggregator.test.ts tests/question/manager.test.ts tests/bot/handlers/question.test.ts --max-warnings=0` — passed.
- `git diff --check` — passed.
- `npm run build` remains blocked by pre-existing repository-wide V2 migration errors outside this follow-up (including stale `@opencode-ai/sdk/v2` imports and unrelated V1-shaped calls). The touched Task 6 files have no build diagnostics.

## Latest review follow-up

### Delivered

- Preserved raw V2 string inputs at the reply boundary; whitespace is only inspected to reject blank input and is never trimmed before validation or `session.form.reply`.
- Replaced server-provided regex compilation with a deliberately narrow bridge allowlist. `^[a-z]+$` is supported; unsupported patterns, including `^(a+)+$`, stay invalid and retain the field for correction without executing server-delivered regex in the Telegram handler.
- Preserved V2 `hidden`, `when`, and typed `default` field metadata. The handler evaluates the installed V2 `when` clauses (`eq`/`neq`) against already collected typed answers, skips inactive fields, auto-applies active defaults, and sends only active field values. Hidden defaults are sent without being shown.

### Verification

- RED: `npm test -- --run tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts` — 3 expected failures before implementation (metadata/pattern safety, raw validation, default/conditional payload).
- GREEN: `npm test -- --run tests/summary/aggregator.test.ts tests/question/manager.test.ts tests/bot/handlers/question.test.ts` — passed: 3 files, 50 tests.
- `npx eslint src/summary/aggregator.ts src/question/types.ts src/question/manager.ts src/bot/handlers/question.ts tests/summary/aggregator.test.ts tests/bot/handlers/question.test.ts tests/question/manager.test.ts --max-warnings=0` — passed.
- `git diff --check` — passed.
- `npm run build` remains blocked by existing repository-wide V2 migration errors outside this follow-up; no diagnostics reference changed Task 6 source files.

## Review remediation

### Delivered

- Added an explicit Skip action for optional V2 `string`, `number`, `integer`, and `boolean` fields. It advances without storing or submitting the field key; required scalar fields reject that action.
- Refactored form finalization so answer preparation returns a success flag. Summaries and question state clear only after preparation succeeds. An active hidden required field without a default now reports the validation error and keeps its form state instead of claiming completion.
- Preserved V2 string-field `placeholder` metadata in `Question` and render it as Telegram input guidance.

### TDD and verification

- RED: `npm test -- tests/summary/aggregator.test.ts` — failed for missing placeholder propagation; `npm test -- tests/bot/handlers/question.test.ts` — failed for missing optional skip, hidden-required finalization protection, and placeholder guidance.
- GREEN: `npm test -- tests/summary/aggregator.test.ts tests/question/manager.test.ts tests/bot/handlers/question.test.ts` — passed: 3 files, 54 tests.
- `npx eslint src/bot/handlers/question.ts src/question/types.ts src/summary/aggregator.ts src/i18n/de.ts src/i18n/en.ts src/i18n/es.ts src/i18n/ru.ts src/i18n/zh.ts` — passed.
- `git diff --check` — passed.
- `npm run build` remains blocked by existing repository-wide V2 migration errors outside this follow-up; filtering diagnostics produced no `src/bot/handlers/question.ts` error.
