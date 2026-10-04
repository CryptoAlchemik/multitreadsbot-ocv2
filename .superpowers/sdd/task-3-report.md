# Task 3 report: OpenCode V2 availability, projects, and sessions

## Implemented V2 mappings

- Availability: `client.server.info()` is the health probe. It resolves to `ServerInfo` and throws when unavailable; `checkAvailability()` returns `true`/`false` accordingly.
- Projects: `client.project.list()` resolves directly to `Project[]` (`ProjectListOutput`), not `{ data, error }`. The V2 project directory field is `project.canonical`.
- Sessions: `client.session.list(input?)` resolves to `SessionsResponse` with `{ data, cursor }`. The V2 input is flat (`directory`, `parentID`, `limit`, `cursor`), so page navigation follows `cursor.next`; it no longer requests legacy `roots` or slices a progressively larger list.
- Status: `/status` probes `server.info()`, treats a successful response as healthy, and uses cursor pagination for the global private-chat session count.

The requested legacy `session.status` target does not exist in the Task 3 status call site on this branch. Remaining `session.status` usages are separate command/lifecycle paths and were left for their migration task.

## Verification

- `npm test -- tests/opencode/availability.test.ts tests/opencode/session/sessions.test.ts tests/project/manager.test.ts tests/project/manager-server.test.ts`
  - Passed: 4 files, 12 tests.
- `npm run lint -- --no-ignore ...Task 3 source files...`
  - Passed.
- `npm run build`
  - Remains red with 107 pre-existing/unmigrated V2 errors in unrelated files. The final build output contains no errors in Task 3 changed source files.

## Concern

The old cache-manager tests still encode V1 `{ data, error }`, `start`, and fixed-limit contracts. They require migration with the broader cache/session task and were not changed here beyond production V2 compatibility.
