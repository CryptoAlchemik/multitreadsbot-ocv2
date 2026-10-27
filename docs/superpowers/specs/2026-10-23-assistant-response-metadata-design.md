# Assistant response metadata design

## Goal

Attach reliable run metadata to every completed assistant response, regardless of whether the run started from a normal Telegram prompt, `/new`, a custom command, a scheduled task, or the orchestrator.

The footer must report the actual models, agent, elapsed time, token usage, cache usage, and subagent activity for that run without leaking state into a later response.

## Telegram format

The footer is exactly two compact lines. It uses icons instead of textual labels and contains no spaces around separators.

Example without subagents:

```text
🛠Build·🤖gpt-5.6-sol·🕒42.1s
👤Σ12.5k(📥9.1k·📤2.9k·🧠500)·♻️38.2k↓/0↑
```

Example with subagents:

```text
🛠Build·🤖gpt-5.6-sol·🕒42.1s
👤Σ12.5k(📥9.1k·📤2.9k·🧠500)·♻️38.2k↓/0↑·🧩3🤖gpt-6-luna·Σ18.7k(📥13.4k·📤4.9k·🧠400)·♻️52.1k↓/1.2k↑
```

Rules:

- `👤` identifies root-session usage without the word `Main`.
- `🧩N` is emitted only when subagents were observed; `N` is the number of distinct child sessions.
- Provider IDs are never displayed. Every distinct actually observed model ID is listed once, in first-seen order. Multiple models are joined with `+` after one `🤖` icon.
- `Σ` is `input + output + reasoning`. Cache reads and writes are excluded from this total.
- `📥`, `📤`, and `🧠` mean input, output, and reasoning tokens.
- `♻️read↓/write↑` reports cache reads and writes separately.
- Token values use compact deterministic notation (`999`, `1k`, `1.2k`, `1.2m`).
- A complete `session.step.ended` event is authoritative, including real zero values. If no token event was observed for a group, that group's metrics segment is omitted instead of displaying misleading zeroes.
- Unknown models are omitted when at least one known model exists; otherwise the configured model ID is used, then `unknown`. Provider IDs are never used as display fallback.
- Agent/model text is trimmed and internal whitespace is collapsed to `_`, so the footer itself contains no spaces.
- The footer has a fixed 700-character budget. Model IDs are appended in first-seen order while they fit; omitted models are represented by `+N`. Metrics and the subagent count are never truncated.
- The footer is appended only to the final Telegram chunk of a split response.

## Run lifecycle

`AssistantRunState` becomes the single owner of response metadata. A run is keyed by the existing scoped `SessionRoute` and records:

- root session ID and start timestamp;
- configured agent and configured model fallback;
- observed root models;
- accumulated root token usage;
- distinct child session IDs, their observed models, and accumulated token usage;
- deduplication keys for completed assistant steps.

All code paths that ask OpenCode to produce an assistant response must start a run through one shared helper before invoking `session.prompt` or `session.command`. Existing prompt queuing/interaction guards prevent overlapping root turns in one route. If a caller nevertheless starts another turn for the same route, the new run replaces the stale run and logs a warning rather than mixing two responses.

A run is removed after successful final delivery. It is also cleared on prompt failure, execution failure, interruption, abort, empty completion, and idle finalization without assistant text. Cleanup prevents metadata from one run being attached to a later response.

## Event correlation

The summary aggregator forwards structured lifecycle data rather than formatting the footer itself:

- `session.step.started` contains `sessionID`, `assistantMessageID`, `agent`, `model`, and `started`; it identifies the actual agent/model for that assistant step;
- `session.step.ended` contains `sessionID`, `assistantMessageID`, tokens, cache usage, and the durable event identity; it contributes usage once per unique event ID;
- `session.created` with `parentID` registers a child session and its optional initial `agent`/`model`;
- `session.agent.selected` and `session.model.selected` update the observed values for root or child sessions when selection changes;
- existing parent/root route resolution associates nested work with the root Telegram run.

These fields are confirmed by the installed `@opencode/client` V2 declarations. The configured agent/model captured immediately before dispatch are fallback values only; observed step data takes display priority.

Root-session usage and descendant-session usage are accumulated separately. A subagent is one distinct descendant session ID created under the tracked root during the active run. Repeated steps in the same child do not increment the count; nested descendant sessions each count once. A reused descendant session is still counted once per active root run when it emits an observed step. Child creation that arrives before task metadata is retained by the existing parent-session tracking and enriched later.

The durable top-level event `id` is the primary deduplication key. For synthetic tests or compatibility events without an ID, the fallback key is `sessionID + assistantMessageID + durable.seq`; an event with none of these stable identities is ignored for accounting and logged. The implementation never sums both message-history totals and SSE step totals.

Elapsed time is measured from dispatch immediately before the OpenCode call to the completion/idle signal that commits final delivery. It includes model/tool/subagent execution and excludes Telegram send/retry time. Retry events continue the same run. Empty completion, failure, interruption, or abort clears the run without emitting a footer.

## Integration boundaries

- `src/bot/assistant-run-state.ts`: lifecycle, correlation, deduplication, and metrics state.
- `src/bot/utils/assistant-run-footer.ts`: pure compact two-line formatter.
- `src/summary/aggregator.ts`: recognize relevant V2 events and expose metadata callbacks.
- Prompt-producing handlers (`prompt`, `/new`, commands, scheduled task executor, orchestrator): use the shared run-start helper.
- `src/bot/index.ts`: connect aggregator callbacks to run state and append/finish the footer during final delivery.

No database reads or new dependencies are required.

## Error handling

- Unknown or incomplete SSE data must not block response delivery.
- Duplicate/replayed events must not increase totals.
- Events for sessions with no active tracked run are ignored.
- Formatting is total and deterministic even when models or token fields are absent.
- Failures to update metadata are logged at debug/warn level with route/session context but do not fail Telegram delivery.

## Verification

Tests cover:

- exact two-line formatting, compact separators, token abbreviation, and conditional subagent segment;
- exact absence of provider IDs and the words `Main`, `Subagents`, `input`, `output`, `reasoning`, and `cache` in every formatter branch;
- root and subagent token separation, cache accounting, model deduplication, and replay deduplication;
- child model capture from `session.created` and updates from `session.model.selected`;
- normal prompts, `/new` initial prompts, commands, scheduled tasks, and orchestrator runs;
- cleanup after success, failure, interruption, abort, empty completion, and idle without completion;
- no stale footer on a later response;
- event ordering (child creation/model selection before and after step events), replay, and late events after cleanup;
- replacement of an unexpected overlapping run without metric mixing;
- footer placement on the final Telegram chunk and deterministic model truncation within the 700-character budget;
- full `npm run build`, `npm run lint`, and `npm test` checks.
