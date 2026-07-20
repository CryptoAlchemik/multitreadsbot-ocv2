# Task 14 Report: Scoped OpenCode Clients

## Scope completed

Converted Task 14's direct OpenCode API paths to scope/server-aware clients:

- Commands, MCPs, and skills resolve their client with `getClientForScope(scopeKey)`.
- Command execution, prompt dispatch/status, session end, rename, compaction, permission replies, and question replies resolve the owning session/project server with `getClientForServer(serverId)`.
- Agent discovery/current-agent lookup and model catalog selection resolve the calling scope's server.
- Scheduled-task creation captures `serverId`, schedule parsing receives that ID, persisted task records retain it, sanitization defaults legacy records to `"default"`, and executor calls (including interactive request cleanup and temporary session deletion) run through `getClientForServer(task.serverId ?? "default")`.

No business behavior was changed other than client selection and scheduled-task `serverId` persistence.

## RED evidence

Before production changes, added scoped-client regression expectations in the six required suites. The required command failed as intended with six assertions reporting that `getClientForScope`/`getClientForServer` had zero calls:

- commands client list
- MCP list
- skills list
- permission reply
- question reply
- scheduled-task executor

The initial focused run ended with `6 failed | 52 passed`; each failure was due to the missing scoped-client call, not test setup. After minimal implementation, the same command passed with `58 passed`.

## Verification

- `npm test -- tests/bot/commands/commands.test.ts tests/bot/commands/mcps.test.ts tests/bot/commands/skills.test.ts tests/bot/handlers/permission.test.ts tests/bot/handlers/question.test.ts tests/scheduled-task/executor.test.ts` — PASS, 58 tests.
- `npm test -- tests/bot/commands/task.test.ts tests/settings/scheduled-task-topics.test.ts` — PASS, 7 tests.
- `npm run build` — PASS (`tsc`).
- `git diff --check` — PASS.
- LSP diagnostics could not run because the tool rejected the directory extension/path invocation; the passing TypeScript build is the type-check evidence.

## Retained direct `opencodeClient` usages

- `src/server/client-scope.ts`: required default-client compatibility implementation and client type source.
- `src/opencode/client.ts`: the default client definition.
- `src/bot/commands/status.ts`: existing explicit `default` compatibility branch; the non-default branch already constructs the selected-server client.
- `src/session/history.ts`: default parameter compatibility for callers that do not yet have route context.
- `src/project/manager.ts`: legacy default-parameter/project compatibility APIs.
- `src/session/cache-manager.ts`: shared default-server cache compatibility integration.
- `src/model/capabilities.ts`, `src/variant/manager.ts`, `src/pinned/manager.ts`: legacy manager APIs currently lack a scope/server input at their exported call contracts; not changed to avoid unrelated signature propagation.

## Concerns

- `package-lock.json` was already modified before this work and remains intentionally unstaged, unedited, and uncommitted.
- The retained legacy APIs above should receive a dedicated follow-up if their callers need multi-server routing; this task did not expand their public contracts beyond Task 14's bounded migration.

## Review-fix addendum

Addressed the Task 14 review findings in a follow-up commit:

- Question state now stores the `SessionRoute` delivered by the aggregator through `bot/index.ts`. The answer handler selects that route's `serverId` before considering current session/project fallback state.
- Permission pending records now retain the event `SessionRoute` delivered through `bot/index.ts` and `showPermissionRequest`. The reply handler selects the stored route server before any inferred fallback.
- Model catalog valid-key, full-catalog, TTL, and in-flight state are now isolated in a `Map` keyed by resolved `serverId`. Catalog consumers reuse that per-server entry; reconciliation resolves validation independently for each scope.
- Model search now forwards the current scope to prevent default-scope catalog reuse from the model UI.

### Review-fix RED/GREEN evidence

RED: Added tests with a `server-origin` route while current manager state remained default/fallback. Both question and permission reply tests failed by observing `getClientForServer("default")` instead of `"server-origin"`. A two-server model test failed because the second server reused the first server's cached valid model keys and removed its own model.

GREEN: After route persistence and server-keyed cache changes, the ownership and cache tests pass. The verification run passed 80 tests across the required six Task 14 suites plus model and question manager coverage, followed by a successful `npm run build` and `git diff --check`.
