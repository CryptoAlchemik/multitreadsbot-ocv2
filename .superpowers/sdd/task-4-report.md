# Task 4 report: V2 prompt, session creation, and interrupt

## Implemented

- Replaced legacy `session.promptAsync`, `session.status`, and `session.abort` usage in the prompt, `/new`, and abort flows with V2 `prompt`, `active`, and `interrupt` APIs.
- Migrated session creation to `{ location: { directory } }` and session title polling to `get({ sessionID })`.
- Preserved prompt queueing, fire-and-forget submission, busy detection, attachment forwarding, and project logger error handling.
- Updated focused tests for the V2 request and response contracts, including attachment forwarding and interrupt request scoping.

## V2 contract note

The installed `@opencode/client@2.0.22` promise client declares flattened request objects: `prompt({ sessionID, text, files })`, `interrupt({ sessionID })`, `create({ location })`, `get({ sessionID })`, and `active()`. The implementation follows those declarations rather than the brief's illustrative path/body envelope.

## Verification

- `npm test -- tests/bot/handlers/prompt.test.ts tests/bot/commands/new.test.ts tests/bot/commands/stop.test.ts` — 18 tests passed.
- `npx eslint src/bot/handlers/prompt.ts src/bot/commands/new.ts src/bot/commands/abort.ts tests/bot/handlers/prompt.test.ts tests/bot/commands/new.test.ts tests/bot/commands/stop.test.ts --max-warnings=0` — passed.
- `npm run build` remains blocked by migration errors outside Task 4; the changed source files no longer appear in the filtered TypeScript errors.

## Follow-up review fix

- Handled rejected V2 `client.session.create` calls in `processUserPrompt`: the handler logs scope, directory, and server context, replies with `bot.create_session_error`, returns `false`, and does not submit a prompt.
- Added a focused regression test using `scopedSessionCreateMock.mockRejectedValue(...)` to lock the rejection behavior.
- Verification: `npm test -- tests/bot/handlers/prompt.test.ts` (11 passed) and `npx eslint src/bot/handlers/prompt.ts tests/bot/handlers/prompt.test.ts --max-warnings=0` (passed).
