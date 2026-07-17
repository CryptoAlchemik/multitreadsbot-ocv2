# Multi-Server Stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add multi-server OpenCode support to one Telegram bot, with server-scoped projects/sessions/events and lifecycle management through the existing `opencode-stack.sh` supervisor on local or SSH-managed hosts.

**Architecture:** Introduce a `serverId` boundary across config, persisted state, OpenCode SDK clients, SSE subscriptions, topic bindings, scheduled tasks, and UI. OpenCode API/SSE traffic uses public server URLs; lifecycle/status uses each server's stack helper (`opencode-stack.sh start|stop|restart|status`) locally or through SSH. Stack service status is driven by a separate stack-services config so `/status` reports the applications actually watched by the supervisor.

**Tech Stack:** TypeScript 5.x, Node.js 20+, grammY, `@opencode-ai/sdk`, Vitest, Bash `opencode-stack.sh`, SSH aliases from `~/.ssh/config`.

## Global Constraints

- Use TypeScript strict mode and ESM `NodeNext` imports with `.js` suffixes.
- Lifecycle commands must route through `opencode-stack.sh`; do not start raw background `npm start`, `node dist/index.js`, or manual process kills from bot code.
- Do not store SSH private keys or OpenCode passwords in `settings.json`, `servers.json`, or stack service config; use `~/.ssh/config`, `.env`, or `/etc/default/opencode-stack` references.
- Remote OpenCode API endpoints are public and are used for SDK/SSE traffic; SSH is used for stack lifecycle/status commands.
- SSH tunnel mode is not MVP; reserve it only in docs/config vocabulary for future fallback.
- Session topics inherit `serverId` when created and cannot switch servers later.
- Same project paths across servers are valid and must be keyed by `serverId + worktree`.
- Protected stages, especially `prod`, must support confirmation gates before destructive stack actions and prompt execution.
- Do not copy GPL code from reference repositories. Prefer reimplementation over copying snippets.
- Add/update tests before implementation changes for each task. Run targeted tests after each task; run `npm run build`, `npm run lint`, and `npm test` before claiming completion.

---

## File Structure

- Create `src/server/types.ts`: shared multi-server config/status/policy types.
- Create `src/server/registry.ts`: load and validate central `servers.json`, with legacy single-server fallback.
- Create `src/server/client-provider.ts`: create/cache OpenCode SDK clients by `serverId`.
- Create `src/server/management.ts`: local/SSH stack command runner for `start`, `stop`, `restart`, and `status`.
- Create `src/server/policy.ts`: protected-stage confirmation helpers.
- Create `src/service/stack-config.ts`: load stack service config used by status and stack helper JSON output.
- Modify `src/service/stack-status.ts`: read config-driven service specs instead of hardcoded list.
- Modify `opencode-stack.sh`: add `OPENCODE_STACK_CONFIG`, config-driven service status, and `status --json`, while keeping current defaults.
- Modify `src/runtime/paths.ts`: expose `serversFilePath` and `stackServicesFilePath`.
- Modify `src/settings/manager.ts`: persist `serverId` on project/session/topic/scheduled state and migrate old settings.
- Modify `src/opencode/events.ts`: key workers by `serverId + directory`, use server-scoped client lookup.
- Modify bot commands and handlers to resolve clients by `scopeKey` instead of global `opencodeClient`.
- Create `src/bot/commands/servers.ts`: `/servers` list/select/health/lifecycle UI.
- Modify `README.md`, `PRODUCT.md`, `.env.example` if present, and add stack config docs.

---

### Task 1: Runtime Paths And Server Types

**Files:**
- Modify: `src/runtime/paths.ts`
- Create: `src/server/types.ts`
- Test: `tests/runtime/paths.test.ts`
- Test: `tests/server/types.test.ts`

**Interfaces:**
- Produces `RuntimePaths.serversFilePath: string`.
- Produces `RuntimePaths.stackServicesFilePath: string`.
- Produces `ServerConfig`, `ServerApiConfig`, `ServerManagementConfig`, `ServerPolicyConfig`, `ServersConfigFile`, `ServerStatusSummary`.

- [ ] **Step 1: Write failing runtime path test**

Add a test that sets `OPENCODE_TELEGRAM_HOME=/tmp/opencode-telegram-test-home`, imports `getRuntimePaths()`, and expects:

```typescript
expect(getRuntimePaths()).toMatchObject({
  serversFilePath: "/tmp/opencode-telegram-test-home/servers.json",
  stackServicesFilePath: "/tmp/opencode-telegram-test-home/stack-services.json",
});
```

- [ ] **Step 2: Run path test**

Run: `npm test -- tests/runtime/paths.test.ts`

Expected: FAIL because the new fields do not exist.

- [ ] **Step 3: Add path fields**

Add `serversFilePath` and `stackServicesFilePath` to `RuntimePaths` and return them from `getRuntimePaths()` using `path.join(appHome, "servers.json")` and `path.join(appHome, "stack-services.json")`.

- [ ] **Step 4: Write server type compile test**

Create `tests/server/types.test.ts` with a typed `ServerConfig` containing:

```typescript
{
  id: "staging",
  name: "Staging",
  stage: "staging",
  enabled: true,
  api: { url: "https://staging-opencode.example.com", username: "opencode", passwordEnv: "OPENCODE_STAGING_PASSWORD" },
  management: { mode: "stack", sshAlias: "staging-box", stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh" },
  policy: { requiresConfirmation: false }
}
```

Assert `server.management.mode === "stack"`.

- [ ] **Step 5: Run type test**

Run: `npm test -- tests/server/types.test.ts`

Expected: FAIL because `src/server/types.ts` does not exist.

- [ ] **Step 6: Implement `src/server/types.ts`**

Define these exported types exactly:

```typescript
export type ServerStage = "dev" | "staging" | "prod" | "custom";
export interface ServerApiConfig { url: string; username?: string; passwordEnv?: string; }
export type ServerManagementMode = "stack" | "external" | "systemd" | "command" | "tunnel";
export interface StackServerManagementConfig { mode: "stack"; sshAlias?: string; stackScript: string; statusFormat?: "json" | "text"; }
export interface ExternalServerManagementConfig { mode: "external"; }
export interface SystemdServerManagementConfig { mode: "systemd"; sshAlias?: string; serviceName: string; scope?: "user" | "system"; }
export interface CommandServerManagementConfig { mode: "command"; sshAlias?: string; startCommand?: string; stopCommand?: string; restartCommand?: string; statusCommand?: string; }
export interface TunnelServerManagementConfig { mode: "tunnel"; sshAlias: string; localPort: number; remoteHost: string; remotePort: number; }
export type ServerManagementConfig = StackServerManagementConfig | ExternalServerManagementConfig | SystemdServerManagementConfig | CommandServerManagementConfig | TunnelServerManagementConfig;
export interface ServerPolicyConfig { requiresConfirmation?: boolean; protectedActions?: Array<"prompt" | "start" | "stop" | "restart" | "commands" | "scheduledTask">; }
export interface ServerConfig { id: string; name: string; stage?: ServerStage | string; enabled: boolean; api: ServerApiConfig; management: ServerManagementConfig; policy?: ServerPolicyConfig; }
export interface ServersConfigFile { defaultServerId?: string; servers: ServerConfig[]; }
export interface ServerStatusSummary { serverId: string; apiHealthy: boolean | null; managementHealthy: boolean | null; message?: string; }
```

- [ ] **Step 7: Verify Task 1**

Run: `npm test -- tests/runtime/paths.test.ts tests/server/types.test.ts`

Expected: PASS.

---

### Task 2: Server Registry With Legacy Fallback

**Files:**
- Create: `src/server/registry.ts`
- Test: `tests/server/registry.test.ts`

**Interfaces:**
- Consumes `ServerConfig` and `ServersConfigFile`.
- Produces `loadServerRegistry(options?: { filePath?: string }): Promise<ServerRegistry>`.
- Produces `ServerRegistry.getServers()`, `getEnabledServers()`, `getDefaultServer()`, `getServer(serverId)`, `hasServer(serverId)`.

- [ ] **Step 1: Write failing registry tests**

Test three behaviours:

```typescript
expect(registry.getDefaultServer().id).toBe("staging");
expect(registry.getEnabledServers().map((server) => server.id)).toEqual(["staging"]);
await expect(loadServerRegistry({ filePath })).rejects.toThrow("Duplicate server id: same");
```

Also test absent `servers.json` with `OPENCODE_API_URL=https://legacy.example.com`, `OPENCODE_SERVER_USERNAME=legacy-user`, `OPENCODE_SERVER_PASSWORD=legacy-password`; expect a server `{ id: "default", name: "Default OpenCode", api.url: "https://legacy.example.com", management.mode: "stack" }`.

- [ ] **Step 2: Run registry tests**

Run: `npm test -- tests/server/registry.test.ts`

Expected: FAIL because `registry.ts` does not exist.

- [ ] **Step 3: Implement registry**

Implement JSON loading from `options.filePath ?? getRuntimePaths().serversFilePath`. Validate non-empty `servers`, unique `id`, required `name`, required `api.url`, required `management.mode`, and `stackScript` when `mode === "stack"`. If file is missing, return one legacy server from current `config.opencode` with `id: "default"`, `management.mode: "stack"`, and `stackScript: process.env.OPENCODE_STACK_SCRIPT ?? "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh"`.

- [ ] **Step 4: Verify Task 2**

Run: `npm test -- tests/server/registry.test.ts`

Expected: PASS.

---

### Task 3: Stack Services Config And Local Status

**Files:**
- Create: `src/service/stack-config.ts`
- Modify: `src/service/stack-status.ts`
- Test: `tests/service/stack-config.test.ts`
- Test: `tests/service/stack-status.test.ts`

**Interfaces:**
- Produces `StackServicesConfig`, `StackServiceSpec`, `loadStackServicesConfig(options?: { filePath?: string })`.
- Extends `ServiceStatus` with `id`, `enabled`, and optional `disabledReason`.
- Extends `checkStackServices(options?: { configFilePath?: string })`.

- [ ] **Step 1: Write failing stack config tests**

Test loading `stack-services.json` with one enabled shell service and missing file fallback. Missing file fallback must include `opencode-server`, `telegram-bot`, `cli-proxy-api`, and disabled `cli-tg-bot` with reason `external supervisor owns it`.

- [ ] **Step 2: Run stack config tests**

Run: `npm test -- tests/service/stack-config.test.ts`

Expected: FAIL because `stack-config.ts` does not exist.

- [ ] **Step 3: Implement stack config loader**

Create a loader with default config matching current `opencode-stack.sh` services:

```typescript
opencode-server -> shell marker opencode-stack.opencode-server, health http://127.0.0.1:4416/healthz with auth env OPENCODE_SERVER_PASSWORD
telegram-bot -> shell marker opencode-stack.telegram-bot
telegram-bot-ocsingle -> shell marker opencode-stack.telegram-bot-ocsingle
cli-proxy-api -> docker container cli-proxy-api, health http://127.0.0.1:8317/healthz
cli-tg-bot -> disabled shell marker opencode-stack.cli-tg-bot
```

- [ ] **Step 4: Write failing stack status test**

Test that `checkStackServices({ configFilePath })` returns disabled services from config as:

```typescript
{
  id: "telegram-bot",
  name: "Telegram Bot",
  enabled: false,
  running: false,
  healthy: null,
  disabledReason: "central bot owns Telegram polling"
}
```

- [ ] **Step 5: Run stack status test**

Run: `npm test -- tests/service/stack-status.test.ts`

Expected: FAIL because status is hardcoded and lacks disabled handling.

- [ ] **Step 6: Implement config-driven status**

Modify `stack-status.ts` to load config, check shell pid files from `config.stateDir`, check docker containers only for enabled docker services, and skip health checks when disabled or not running.

- [ ] **Step 7: Verify Task 3**

Run: `npm test -- tests/service/stack-config.test.ts tests/service/stack-status.test.ts tests/bot/commands/status.test.ts`

Expected: PASS. Update existing status fixtures to include `id` and `enabled` while preserving rendered output for enabled services.

---

### Task 4: JSON Status In `opencode-stack.sh`

**Files:**
- Modify: `opencode-stack.sh`
- Test: `tests/service/stack-script.test.ts`

**Interfaces:**
- Produces `opencode-stack.sh status --json`.
- JSON contains `appName`, `stateDir`, and `services[]` with `id`, `name`, `enabled`, `running`, `healthy`, `pid`, `disabledReason`.

- [ ] **Step 1: Write failing script test**

Create a Vitest test that executes:

```typescript
execFileAsync("/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh", ["status", "--json"], { timeout: 10000 })
```

Parse `stdout` as JSON and expect `appName === "opencode-stack"` and at least one service with `id === "opencode-server"`.

- [ ] **Step 2: Run script test**

Run: `npm test -- tests/service/stack-script.test.ts`

Expected: FAIL because current script prints human text.

- [ ] **Step 3: Add JSON status without changing human status**

Add shell helpers `json_escape`, `status_service_json`, and `status_all_json`. Use current markers and health URLs. Change case arm to:

```bash
status)
  if [[ "${2:-}" == "--json" ]]; then
    status_all_json
  else
    status_all
  fi
  ;;
```

- [ ] **Step 4: Verify Task 4**

Run: `npm test -- tests/service/stack-script.test.ts`

Expected: PASS.

---

### Task 5: Stack Management Manager

**Files:**
- Create: `src/server/management.ts`
- Test: `tests/server/management.test.ts`

**Interfaces:**
- Produces `ServerStackAction = "start" | "stop" | "restart" | "status"`.
- Produces `ServerManagementResult { success: boolean; stdout?: string; stderr?: string; error?: string }`.
- Produces `ServerManagementManager.run(server: ServerConfig, action: ServerStackAction)`.

- [ ] **Step 1: Write failing management tests**

Test local stack invokes `execFile(stackScript, ["restart"], { timeout: 30000 })`. Test SSH stack invokes `execFile("ssh", [sshAlias, stackScript, "status", "--json"], { timeout: 30000 })`. Test `external` returns `success: false` with `external-managed` and does not call exec.

- [ ] **Step 2: Run management tests**

Run: `npm test -- tests/server/management.test.ts`

Expected: FAIL because manager does not exist.

- [ ] **Step 3: Implement manager**

Use `promisify(execFile)`. For `mode: "stack"`, run local or SSH command. For `status`, append `--json`. For `external`, return a non-throwing failure. For `systemd`, `command`, and `tunnel`, return `Management mode <mode> is not implemented in MVP`.

- [ ] **Step 4: Verify Task 5**

Run: `npm test -- tests/server/management.test.ts`

Expected: PASS.

---

### Task 6: OpenCode Client Provider

**Files:**
- Create: `src/server/client-provider.ts`
- Modify: `src/opencode/client.ts`
- Test: `tests/server/client-provider.test.ts`

**Interfaces:**
- Produces `OpenCodeClientProvider.getClient(serverId: string)`.
- Produces `OpenCodeClientProvider.getClientForServer(server: ServerConfig)`.
- Existing `opencodeClient` remains as compatibility default until all callers move.

- [ ] **Step 1: Write failing provider tests**

Test that clients are cached by `serverId`. Test that `api.passwordEnv` creates `Authorization: Basic <base64(username:password)>` from env. Inject a fake `createClient` function to avoid SDK coupling.

- [ ] **Step 2: Run provider tests**

Run: `npm test -- tests/server/client-provider.test.ts`

Expected: FAIL because provider does not exist.

- [ ] **Step 3: Implement provider**

Create provider using `createOpencodeClient({ baseUrl: server.api.url, headers })`. Default username is `opencode` when password env is set and username is omitted. Cache only `getClient(serverId)` results. Add comment in `src/opencode/client.ts`: `Compatibility default client. New multi-server code should use OpenCodeClientProvider.`

- [ ] **Step 4: Verify Task 6**

Run: `npm test -- tests/server/client-provider.test.ts`

Expected: PASS.

---

### Task 7: Persist `serverId` In Settings

**Files:**
- Modify: `src/settings/manager.ts`
- Test: `tests/settings/scoped-settings.test.ts`
- Test: `tests/settings/migration.test.ts`

**Interfaces:**
- Modifies `ProjectInfo` to include `serverId: string`.
- Modifies `SessionInfo` to include `serverId: string`.
- Modifies `TopicSessionBinding` to include `serverId: string`.
- Old settings without `serverId` migrate to `default`.

- [ ] **Step 1: Write failing settings migration tests**

Add tests loading legacy settings with project/session/topic binding lacking `serverId`; after `loadSettings()`, expect `getCurrentProject(scopeKey)?.serverId === "default"`, `getCurrentSession(scopeKey)?.serverId === "default"`, and topic bindings include `serverId: "default"`.

- [ ] **Step 2: Run settings tests**

Run: `npm test -- tests/settings/scoped-settings.test.ts tests/settings/migration.test.ts`

Expected: FAIL because types and migration lack `serverId`.

- [ ] **Step 3: Update types and clone helpers**

Add `serverId` to interfaces. Ensure all clone helpers preserve it. For any project/session being set without `serverId` during transition, normalize to `"default"` in `setCurrentProject`, `setCurrentSession`, and binding registration.

- [ ] **Step 4: Update migration paths**

In settings normalization/migration code, add `serverId: "default"` when absent on persisted project, session, topic binding, scheduled task target, and session directory cache entries if present.

- [ ] **Step 5: Verify Task 7**

Run: `npm test -- tests/settings/scoped-settings.test.ts tests/settings/migration.test.ts tests/topic/manager.test.ts`

Expected: PASS.

---

### Task 8: Server-Scoped Event Subscriptions

**Files:**
- Modify: `src/opencode/events.ts`
- Test: `tests/opencode/events.test.ts`

**Interfaces:**
- Changes `subscribeToEvents(directory, callback)` to compatibility wrapper using `serverId: "default"`.
- Adds `subscribeToServerEvents(serverId: string, directory: string, callback: EventCallback)`.
- Adds `unsubscribeFromServerEvents(serverId: string, directory: string, callback: EventCallback)`.
- Adds `stopEventListening(serverId?: string, directory?: string)` or equivalent overload that can stop by scoped key.

- [ ] **Step 1: Write failing same-directory multi-server test**

In `tests/opencode/events.test.ts`, mock the client provider or `getClientForServerId`. Subscribe to `serverA` and `serverB` with the same `/repo/app`; expect two separate `event.subscribe({ directory: "/repo/app" })` calls and no callback cross-delivery.

- [ ] **Step 2: Run events tests**

Run: `npm test -- tests/opencode/events.test.ts`

Expected: FAIL because workers are keyed only by directory.

- [ ] **Step 3: Implement server-scoped worker keys**

Change worker identity from `directory` to `{ serverId, directory, key: `${serverId}:${directory}` }`. Use client provider to call `client.event.subscribe({ directory }, { signal })`. Keep existing `subscribeToEvents(directory, callback)` as wrapper for `"default"` to reduce immediate blast radius.

- [ ] **Step 4: Verify Task 8**

Run: `npm test -- tests/opencode/events.test.ts`

Expected: PASS.

---

### Task 9: Current Server Selection And `/servers` Command

**Files:**
- Create: `src/server/scope.ts`
- Create: `src/bot/commands/servers.ts`
- Modify: `src/bot/commands/constants.ts`
- Modify: `src/bot/commands/definitions.ts`
- Modify: `src/bot/index.ts`
- Modify: `src/i18n/en.ts`, `src/i18n/ru.ts`, and other locale files with English fallback if needed.
- Test: `tests/bot/commands/servers.test.ts`

**Interfaces:**
- Produces `getCurrentServerId(scopeKey: string): string`.
- Produces `setCurrentServerId(serverId: string, scopeKey: string): void`.
- Produces `serversCommand(ctx)` and `handleServersCallback(ctx)`.
- Adds `BOT_COMMAND.SERVERS = "servers"`.

- [ ] **Step 1: Write failing command tests**

Test `/servers` lists enabled servers and marks current. Test selecting a server stores it for General/DM scope. Test selecting server in a session topic returns a locked-topic message and does not change state.

- [ ] **Step 2: Run command tests**

Run: `npm test -- tests/bot/commands/servers.test.ts`

Expected: FAIL because command does not exist.

- [ ] **Step 3: Implement current server scope helpers**

Store selected server in settings scoped state. If absent, return registry default server. Do not allow changing `serverId` when `getCurrentSession(scopeKey)` exists or when topic binding exists.

- [ ] **Step 4: Implement `/servers` UI**

List enabled servers with stage/name/API URL. Callback data must include server id and must be bounded under Telegram callback length. Add buttons for `select`, `status`, `start`, `stop`, `restart` if stack-managed.

- [ ] **Step 5: Register command and i18n**

Add `BOT_COMMAND.SERVERS`, command definition, DM allowed command, bot handler, callback handler, and localized descriptions.

- [ ] **Step 6: Verify Task 9**

Run: `npm test -- tests/bot/commands/servers.test.ts tests/bot/commands/help.test.ts tests/bot/middleware/unknown-command.test.ts`

Expected: PASS.

---

### Task 10: Lifecycle Commands Use Stack Management For Selected Server

**Files:**
- Modify: `src/bot/commands/opencode-start.ts`
- Modify: `src/bot/commands/opencode-stop.ts`
- Modify: `src/bot/commands/opencode-restart.ts`
- Test: `tests/bot/commands/opencode-restart.test.ts`
- Add/modify tests for start/stop command files if absent.

**Interfaces:**
- Commands resolve current `serverId` from scope and call `ServerManagementManager.run(server, action)`.
- Protected stages require confirmation before `stop` and `restart`.

- [ ] **Step 1: Write failing lifecycle tests**

Test `/opencode_restart` on selected `staging` invokes stack restart through manager with server id `staging`. Test external-managed server replies with external-managed error. Test prod server returns confirmation prompt before restart.

- [ ] **Step 2: Run lifecycle tests**

Run: `npm test -- tests/bot/commands/opencode-restart.test.ts tests/process/manager.test.ts`

Expected: FAIL because command still uses old process manager semantics.

- [ ] **Step 3: Refactor commands**

Use `loadServerRegistry()`, `getCurrentServerId(scopeKey)`, and `serverManagementManager.run(server, action)`. Keep `processManager.restartStack()` only as a compatibility path for default local server if needed by existing tests, but prefer server management.

- [ ] **Step 4: Add confirmation handling**

Implement simple inline confirmation metadata for protected `stop`/`restart`, or reuse existing interaction manager patterns if available. Confirmation callback must re-resolve server config before executing.

- [ ] **Step 5: Verify Task 10**

Run: `npm test -- tests/bot/commands/opencode-restart.test.ts tests/process/manager.test.ts`

Expected: PASS.

---

### Task 11: Server-Scoped Status Command

**Files:**
- Modify: `src/bot/commands/status.ts`
- Test: `tests/bot/commands/status.test.ts`

**Interfaces:**
- `/status` uses selected server's OpenCode client for health, projects, sessions.
- `/status` shows server name/stage/API URL and stack services from selected server.

- [ ] **Step 1: Write failing status tests**

Test group status includes `Server: Staging` and stack services returned by selected server management/status. Test DM status aggregates counts from selected server, not global default client.

- [ ] **Step 2: Run status tests**

Run: `npm test -- tests/bot/commands/status.test.ts`

Expected: FAIL because status imports global `opencodeClient` and local stack status.

- [ ] **Step 3: Refactor status command**

Resolve `serverId`, get server config, create client through provider, call `client.global.health()`, and format current server. For stack status, prefer `serverManagementManager.run(server, "status")` and parse JSON; fallback to local `checkStackServices()` only for default local stack if management status fails.

- [ ] **Step 4: Verify Task 11**

Run: `npm test -- tests/bot/commands/status.test.ts`

Expected: PASS.

---

### Task 12: Server-Scoped Projects, Sessions, New Session, Abort

**Files:**
- Modify: `src/bot/commands/projects.ts`
- Modify: `src/bot/commands/sessions.ts`
- Modify: `src/bot/commands/new.ts`
- Modify: `src/bot/commands/abort.ts`
- Modify: `src/project/manager.ts`, `src/session/manager.ts` if needed.
- Test: `tests/bot/commands/projects.test.ts`
- Test: `tests/bot/commands/sessions.test.ts`
- Test: `tests/bot/commands/new.test.ts`
- Test: `tests/bot/commands/stop.test.ts` or abort command tests.

**Interfaces:**
- Project/session records always carry `serverId`.
- Commands use `getClientForScope(scopeKey)`.
- Topic creation copies `serverId` into topic scope and topic binding.

- [ ] **Step 1: Write failing multi-server command tests**

Test two servers with same `/srv/app` project path. Selecting project on `staging` stores `{ serverId: "staging", worktree: "/srv/app" }`. Creating a topic from General copies `serverId: "staging"`. `/sessions` queries only staging client.

- [ ] **Step 2: Run command tests**

Run: `npm test -- tests/bot/commands/projects.test.ts tests/bot/commands/sessions.test.ts tests/bot/commands/new.test.ts`

Expected: FAIL because commands use global client and project/session lack `serverId`.

- [ ] **Step 3: Refactor command client access**

Replace direct `opencodeClient` usage in these commands with scope-aware client provider. When setting current project/session, include current `serverId`. When creating topic binding, include `serverId`.

- [ ] **Step 4: Refactor abort**

Abort must use current session's `serverId` rather than selected General server if a topic session exists.

- [ ] **Step 5: Verify Task 12**

Run: `npm test -- tests/bot/commands/projects.test.ts tests/bot/commands/sessions.test.ts tests/bot/commands/new.test.ts tests/bot/commands/stop.test.ts`

Expected: PASS.

---

### Task 13: Server-Scoped Routing For Topic Bindings And SSE Delivery

**Files:**
- Modify: `src/topic/manager.ts`
- Modify: `src/bot/index.ts`
- Modify: `src/summary/aggregator.ts` only if it stores global session without server context.
- Test: `tests/topic/manager.test.ts`
- Test: `tests/bot/index.task-interaction.test.ts`
- Test: `tests/bot/session-output-coordinator.test.ts`

**Interfaces:**
- Session route lookup must not collide when two servers emit same session id or same directory.
- Event subscription setup uses `subscribeToServerEvents(serverId, project.worktree, callback)`.

- [ ] **Step 1: Write failing collision tests**

Add a topic manager test registering two bindings with same `sessionId` on different `serverId`; route lookup by `{ serverId, sessionId }` must return the correct topic. If a compatibility lookup by session id remains, it must return only when unambiguous.

- [ ] **Step 2: Run routing tests**

Run: `npm test -- tests/topic/manager.test.ts tests/opencode/events.test.ts`

Expected: FAIL because topic/session routing is session-id only.

- [ ] **Step 3: Refactor topic binding indexes**

Index topic bindings by `serverId:sessionId`. Keep old session-id lookup only as compatibility fallback for one match. Update all callers in `bot/index.ts` to pass `serverId` when available from event subscription context or current session.

- [ ] **Step 4: Refactor event subscription setup in bot runtime**

Change `eventCallbackByDirectory` to key by `serverId:directory`. Ensure callbacks can close over `serverId` and route final delivery/tool updates using `serverId`.

- [ ] **Step 5: Verify Task 13**

Run: `npm test -- tests/topic/manager.test.ts tests/opencode/events.test.ts tests/bot/session-output-coordinator.test.ts`

Expected: PASS.

---

### Task 14: Convert Remaining OpenCode API Call Sites

**Files:**
- Modify direct `opencodeClient` import sites found by `rg "opencodeClient" src`.
- Likely files: `src/agent/manager.ts`, `src/model/manager.ts`, `src/bot/commands/commands.ts`, `src/bot/commands/mcps.ts`, `src/bot/commands/skills.ts`, `src/bot/handlers/context.ts`, `src/bot/handlers/permission.ts`, `src/bot/handlers/question.ts`, scheduled task executor/runtime.
- Test: existing tests for each modified area.

**Interfaces:**
- API helpers accept `scopeKey` or `serverId` where needed.
- Scheduled task records include `serverId` and execute against stored server.

- [ ] **Step 1: Inventory direct client imports**

Run: `rg "opencodeClient" src --glob "*.ts"`

Expected: list of remaining direct imports.

- [ ] **Step 2: Add failing targeted tests for the highest-risk call sites**

Add tests proving `commands`, `mcps`, `skills`, permission/question replies, and scheduled task execution use the session/project `serverId`, not the default server.

- [ ] **Step 3: Refactor call sites**

Replace direct imports with scope/server-aware helper calls. Avoid changing business logic beyond client selection and `serverId` persistence.

- [ ] **Step 4: Verify Task 14**

Run: `npm test -- tests/bot/commands/commands.test.ts tests/bot/commands/mcps.test.ts tests/bot/commands/skills.test.ts tests/bot/handlers/permission.test.ts tests/bot/handlers/question.test.ts tests/scheduled-task/executor.test.ts`

Expected: PASS.

---

### Task 15: Protected Stage Policy

**Files:**
- Create: `src/server/policy.ts`
- Modify: prompt/lifecycle command paths to call policy guard.
- Test: `tests/server/policy.test.ts`
- Test: command tests touched in Tasks 10 and 12.

**Interfaces:**
- Produces `requiresServerConfirmation(server: ServerConfig, action: ProtectedServerAction): boolean`.
- Produces `ProtectedServerAction = "prompt" | "start" | "stop" | "restart" | "commands" | "scheduledTask"`.

- [ ] **Step 1: Write failing policy tests**

Test `stage: "prod"` defaults to requiring confirmation for `prompt`, `stop`, and `restart`. Test explicit `policy.requiresConfirmation: false` disables default only for non-prod. Test `protectedActions` narrows/expands action list.

- [ ] **Step 2: Run policy tests**

Run: `npm test -- tests/server/policy.test.ts`

Expected: FAIL because policy module does not exist.

- [ ] **Step 3: Implement policy helper**

Implement pure helper with no Telegram dependency. `prod` is protected by default. Explicit `policy.protectedActions` controls action list. `requiresConfirmation: true` protects all listed/default actions.

- [ ] **Step 4: Wire policy into prompt and lifecycle flows**

Before prompt execution on protected server, send confirmation instead of immediate prompt. Before stack `stop`/`restart`, require confirmation. Do not require confirmation for read-only `/status`, `/projects`, `/sessions`.

- [ ] **Step 5: Verify Task 15**

Run: `npm test -- tests/server/policy.test.ts tests/bot/handlers/prompt.test.ts tests/bot/commands/opencode-restart.test.ts`

Expected: PASS.

---

### Task 16: Documentation And Examples

**Files:**
- Modify: `README.md`
- Modify: `PRODUCT.md`
- Modify: `.env.example` if present
- Create: `docs/MULTI_SERVER.md`
- Create: `docs/STACK_CONFIG.md`

**Interfaces:**
- Documents `servers.json`.
- Documents `stack-services.json`.
- Documents SSH alias setup.
- Documents remote API/public control-plane split.
- Documents tunnel mode as future waitlist only.

- [ ] **Step 1: Write docs with concrete examples**

Add examples for `dev`, `staging`, `prod` servers using public API URLs and SSH stack management. Include warning that remote stacks managed by the central bot should normally disable their own `telegram-bot` service to avoid Telegram `getUpdates` 409 conflicts.

- [ ] **Step 2: Update product checklist**

Add current task list entries for multi-server support and stack config. Mark only completed parts if implementation is partial.

- [ ] **Step 3: Verify docs mention security constraints**

Check docs include: no SSH keys in JSON, no passwords in settings, public API must use auth/TLS, tunnel fallback future.

- [ ] **Step 4: Verify Task 16**

Run: `npm run build`

Expected: PASS. Docs-only changes should not affect compile.

---

### Task 17: Full Verification And Cleanup

**Files:**
- No new feature files; cleanup only.

**Interfaces:**
- All new modules are imported through stable paths.
- No accidental global-client use remains in multi-server flows.

- [ ] **Step 1: Search for direct global client usage**

Run: `rg "opencodeClient" src --glob "*.ts"`

Expected: only compatibility module and explicitly justified legacy/default usages remain.

- [ ] **Step 2: Run build**

Run: `npm run build`

Expected: PASS.

- [ ] **Step 3: Run lint**

Run: `npm run lint`

Expected: PASS.

- [ ] **Step 4: Run full test suite**

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Manual stack smoke checks on host**

Run: `/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh status --json`

Expected: valid JSON with `services[]`.

Run: `/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh status`

Expected: existing human-readable status remains usable.

- [ ] **Step 6: Manual Telegram smoke checks**

In a test Telegram group General topic:

```text
/servers -> select staging
/status -> shows staging server and stack services
/projects -> lists staging projects
/new -> creates a topic whose title/status shows staging
topic prompt -> goes to staging OpenCode server
```

Expected: no events from another server appear in the staging topic.

---

## Self-Review

- Spec coverage: The plan covers server config, public API client routing, SSH stack lifecycle, stack-services config, status UI, topic inheritance, same-path CI/CD stages, protected prod policy, tunnel waitlist docs, and migration.
- Placeholder scan: The plan avoids TBD/TODO placeholders. Future tunnel mode is explicitly out of MVP and handled as documentation, not an implementation placeholder.
- Type consistency: `serverId`, `ServerConfig`, `ServerManagementManager`, `OpenCodeClientProvider`, `StackServicesConfig`, and `ServiceStatus` are named consistently across tasks.
