# Task 1 Report: V2 Client Factory and Singleton Provider

## Delivered

- Replaced the V1 SDK client construction in `src/opencode/client.ts` with the real `@opencode/client@2.0.22` API: `OpenCode.make({ baseUrl })`.
- Exported `OpenCodeClientV2` as `ReturnType<typeof OpenCode.make>`.
- Added `makeOpenCodeClient(baseUrl)`, with a module-level URL-keyed cache. Repeated requests for a URL return object-identical clients; different URLs return distinct clients.
- Updated `src/server/client-scope.ts` to alias `OpenCodeClient` to the V2 client type and resolve clients by server API URL through the factory.
- Updated `src/server/client-provider.ts` to delegate to the same factory. This avoids a cache local to a provider instance, which would be discarded because scope resolution constructs providers per lookup.
- Removed V1 client imports and `undici` usage from all files touched by this task.

## Test-Driven Evidence

1. Added `tests/opencode/client.test.ts` before production changes.
2. Initial test run failed as expected because `src/opencode/client.ts` still imported the removed `@opencode-ai/sdk/v2` package.
3. After implementation, the targeted suite passed:

```text
Test Files  3 passed (3)
Tests       5 passed (5)
```

Command:

```bash
npm test -- tests/opencode/client.test.ts tests/server/client-provider.test.ts tests/server/client-scope.test.ts
```

`npm run lint` also passed. `git diff --check` passed.

## Build Status

`npm run build` remains failing, as expected during this staged migration. Errors are in untouched later-migration modules and fall into these categories:

- Existing imports of the removed `@opencode-ai/sdk/v2` package.
- Existing imports of the removed `opencodeClient` compatibility singleton.
- V1 call-site contracts still using V1 endpoints and response wrappers, such as `session.abort`, `session.messages`, `global.health`, `{ data, error }` results, and `directory` request fields.

No compatibility shim was added, so these errors remain visible for subsequent migration tasks.

## Scope and Concerns

- The V2 client declaration was inspected directly. The package exports `OpenCode` as a namespace; `OpenCode.make` accepts `{ baseUrl, fetch?, headers? }` and the package itself declares `OpenCodeClient = ReturnType<typeof OpenCode.make>`.
- V2 factory construction currently passes only `baseUrl`, matching the task brief. The prior per-server Basic-auth header behavior was removed rather than emulated; later migration work must establish the required V2 authentication approach if deployments depend on it.
- The pre-existing untracked migration plan at `docs/superpowers/plans/2026-10-04-opencode-v2-migration.md` was not staged or committed.

## Review Fix: V2 Basic Authentication and Cache Isolation

- Restored the previous per-server Basic-auth behavior in `OpenCodeClientProvider`: when `server.api.passwordEnv` resolves to a non-empty environment value, it creates an `Authorization` header with the configured username or the legacy `opencode` default.
- Passed that header to the V2 factory through `OpenCode.make({ baseUrl, headers })`; no V1 SDK dependency or compatibility shim was reintroduced.
- Updated scope resolution to use `OpenCodeClientProvider`, so direct scoped lookups preserve the same authentication behavior rather than bypassing it.
- Changed the V2 factory cache key to include a SHA-256 digest of normalized headers alongside the URL. Secrets are not logged or embedded in cache keys, and the same URL cannot share a client across distinct authentication contexts.
- Added regression tests that assert the V2 factory inputs for a custom username, the default `opencode` username, and no password (no authorization context), plus cache separation for two credentials at one URL.

### Test Evidence

The added regression tests were first run before the production fix and failed as expected: provider calls supplied only the URL, `OpenCode.make` received no headers, and distinct credential contexts returned the same cached client.

After the fix, the targeted tests passed:

```bash
npm test -- tests/opencode/client.test.ts tests/server/client-provider.test.ts tests/server/client-scope.test.ts
```

```text
Test Files  3 passed (3)
Tests       7 passed (7)
```

Targeted ESLint and `git diff --check` also passed. `npm run build` remains red only for the known unmigrated V1 call sites and removed SDK imports; this fix did not mask or modify those later-migration errors.
