# Task 7 Report — V2 message history

## Status
Completed Task 7 against the installed `@opencode/client@2.0.22` promise client.

## Changes
- Migrated history, agent selection, and pinned usage history from obsolete `session.messages` envelopes to direct `message.list` responses.
- Parsed `MessageInfo` with exhaustive discriminated `type` switches; visible history only includes `user` text and assistant `text` content.
- Preserved compaction usage only for the explicit summary-reload path.
- Migrated the directly affected `/last` and pinned-manager test doubles to V2 response/message shapes.

## TDD
Red command:
```sh
npm test -- tests/opencode/history.test.ts
```
Result: 2 failed as expected: missing `extractTextFromMessage`, and history tried obsolete `client.session.messages`.

## Verification commands and results
```sh
npm test -- tests/opencode/history.test.ts tests/pinned/manager.test.ts tests/bot/commands/last.test.ts
```
Result: 3 test files passed; 17 tests passed.

```sh
npm run lint -- --quiet
```
Result: passed.

```sh
npx tsc --noEmit --pretty false 2>&1 | grep -E 'src/(session/history|agent/manager|pinned/manager)\\.ts' || true
```
Result: no errors in Task 7's new V2 history/message-list logic. Existing deferred V2 migration errors remain in unrelated areas and existing legacy portions of `agent/manager.ts` and `pinned/manager.ts` (for example `app.agents`, `session.diff`, `session.get`, and `config.providers`).

```sh
npm run build
```
Result: fails on the same pre-existing/deferred V2 migration work outside this task (including unresolved `@opencode-ai/sdk/v2` imports and other V1-shaped APIs); Task 7 did not expand that scope.
