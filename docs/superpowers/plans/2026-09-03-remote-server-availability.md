# Remote Server Availability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an administrator soft-disable remote servers and protect normal remote stack commands from indefinitely retrying unreachable SSH hosts, with persisted outage state and automatic/manual recovery.

**Architecture:** Keep administrative enablement in `servers.json`, while storing temporary SSH availability state and notification targets in `settings.json`. A single `RemoteServerAvailabilityManager` wraps SSH stack operations, deduplicates concurrent retry sequences, persists terminal failure after five bounded attempts, and exposes one-attempt probes for the four-hour monitor. Bot command handlers consume this manager rather than calling `ServerManagementManager` directly for remote commands.

**Tech Stack:** TypeScript 5.x, Node.js 20+, grammY, Vitest, existing custom settings manager and logger.

## Global Constraints

- `/server_del <alias>` changes only the matching remote server's `enabled` flag in `servers.json`; it never invokes SSH, deletes configuration, or modifies a remote host.
- The availability map belongs to `settings.json`, not `servers.json`; a disabled server is distinct from a temporarily unavailable enabled server.
- Retry only SSH-managed stack operations. Use five attempts total and wait 1, 2, 4, and 8 minutes before attempts 2 through 5.
- Each SSH subprocess remains bounded by `ServerManagementManager` timeout; no unbounded command or retry loop is allowed.
- An already unavailable remote server is rejected before any SSH command runs.
- Concurrent operations for one server share one availability attempt sequence and send one outage notification per target.
- The four-hour monitor probes only enabled, unavailable SSH-managed stack servers once per period; it never re-enables a soft-disabled server.
- Use `opencode-stack.sh` only through the existing `ServerManagementManager`; do not start or kill processes directly.
- Add tests before production code for every behavior. Use injected delay/scheduler/Telegram send seams so tests do not sleep.
- Preserve existing user changes in `.env`, `docs/STACK_CONFIG.md`, `opencode-stack.sh`, `src/bot/index.ts`, and untracked utility files unless their owner explicitly resolves the overlap.
- Run `npm run build`, `npm run lint`, and `npm test` before declaring the implementation complete.

---

## File Structure

- Create `src/server/availability.ts`: typed availability state, retry coordinator, probe path, and testable dependencies.
- Modify `src/settings/manager.ts`: persist server availability entries using existing settings write queue and migrate missing data to an empty map.
- Modify `src/server/management.ts`: expose one bounded management attempt that availability code can call without changing existing local behavior.
- Modify `src/server/onboarding/registry-writer.ts`: update a server by SSH alias for `/server_del`, retaining server order and `defaultServerId`.
- Create `src/bot/commands/server-delete.ts`: parse `/server_del`, soft-disable the matching remote server, and clear its availability entry.
- Modify `src/bot/commands/server.ts` and `src/bot/commands/server-onboarding-menu.ts`: present and handle unavailable-alias recovery choices.
- Modify `src/bot/commands/status.ts`, `opencode-start.ts`, `opencode-stop.ts`, `opencode-restart.ts`, and `service.ts`: route remote management calls through availability guard and retain existing confirmation behavior.
- Create `src/server/availability-monitor.ts`: four-hour enabled/unavailable remote-server probe orchestration.
- Modify `src/bot/index.ts`: register command/callback handling and lifecycle-owned monitor without overwriting the unrelated current working-tree edits.
- Modify `src/bot/commands/constants.ts`, `definitions.ts`, and every `src/i18n/*.ts`: command and localized messages.
- Modify `docs/MULTI_SERVER.md`, `docs/MULTI_SERVER_RU.md`, `README.md`, and `PRODUCT.md`: public behavior and command documentation.

---

### Task 1: Persist Availability State

**Files:**
- Modify: `src/settings/manager.ts`
- Create: `tests/settings/server-availability.test.ts`

**Interfaces:**
- Produces `ServerAvailabilityRecord`, `ServerAvailabilityNotificationTarget`.
- Produces `getServerAvailability(serverId: string): ServerAvailabilityRecord | undefined`.
- Produces `setServerUnavailable(record: ServerAvailabilityRecord): void`.
- Produces `clearServerUnavailable(serverId: string): void`.
- Produces `getUnavailableServerIds(): readonly string[]`.

- [ ] **Step 1: Write persistence tests before implementation**

```typescript
it("persists an unavailable remote server and clears it", async () => {
  // Given: an empty settings store.
  __resetSettingsForTests();
  const record = {
    serverId: "staging",
    unavailableSince: "2026-09-03T12:00:00.000Z",
    lastError: "Connection timed out",
    notificationTargets: [{ chatId: -100, threadId: null }],
  };

  // When: availability is saved then cleared.
  setServerUnavailable(record);
  await __waitForSettingsWritesForTests();

  // Then: the immutable copy is available and clear removes it.
  expect(getServerAvailability("staging")).toEqual(record);
  clearServerUnavailable("staging");
  await __waitForSettingsWritesForTests();
  expect(getServerAvailability("staging")).toBeUndefined();
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run: `npm test -- tests/settings/server-availability.test.ts`

Expected: FAIL because the availability exports do not exist.

- [ ] **Step 3: Add settings schema migration and accessors**

Add a readonly map field to `Settings`, default it in `createEmptySettings()`, sanitize old/malformed entries while loading, and update existing indexes/write logic. Persist only `{ serverId, unavailableSince, lastError, notificationTargets }`; clone values on read/write so callers cannot mutate the internal map.

- [ ] **Step 4: Add migration and isolation tests**

```typescript
it("loads legacy settings without availability records", async () => {
  // Given: a settings file that predates the field.
  await fs.writeFile(settingsFilePath, JSON.stringify({ settingsVersion: 2, groups: {} }));

  // When: settings initialize.
  await initializeSettings();

  // Then: no unavailable server is inferred.
  expect(getUnavailableServerIds()).toEqual([]);
});

it("does not expose mutable availability state", () => {
  // Given: a stored record.
  setServerUnavailable(record);

  // When: a caller mutates its returned copy.
  const returned = getServerAvailability("staging");
  returned?.notificationTargets.push({ chatId: 42, threadId: null });

  // Then: persisted state stays unchanged.
  expect(getServerAvailability("staging")?.notificationTargets).toEqual([{ chatId: -100, threadId: null }]);
});
```

- [ ] **Step 5: Run focused settings tests and commit**

Run: `npm test -- tests/settings/server-availability.test.ts`

Expected: PASS.

Commit:

```bash
git add src/settings/manager.ts tests/settings/server-availability.test.ts
git commit -m "feat(server): persist remote availability state"
```

### Task 2: Soft-Disable Registry Mutation And `/server_del`

**Files:**
- Modify: `src/server/onboarding/registry-writer.ts`
- Create: `src/bot/commands/server-delete.ts`
- Modify: `src/bot/commands/constants.ts`
- Modify: `src/bot/commands/definitions.ts`
- Modify: `src/i18n/en.ts`, `src/i18n/ru.ts`, `src/i18n/de.ts`, `src/i18n/es.ts`, `src/i18n/fr.ts`, `src/i18n/zh.ts`
- Create: `tests/server/onboarding/registry-writer-disable.test.ts`
- Create: `tests/bot/commands/server-delete.test.ts`

**Interfaces:**
- Produces `disableServerBySshAlias(options: { readonly filePath: string; readonly alias: string }): Promise<ServerConfig>`.
- Produces `serverDeleteCommand(ctx: CommandContext<Context>): Promise<void>`.
- Adds `BOT_COMMAND.SERVER_DELETE = "server_del"`.

- [ ] **Step 1: Write a failing registry writer test**

```typescript
it("disables only the remote server matched by SSH alias", async () => {
  // Given: local and remote ordered entries with a default server.
  await fs.writeFile(filePath, JSON.stringify({ defaultServerId: "default", servers: [local, remote] }));

  // When: the remote alias is disabled.
  const disabled = await disableServerBySshAlias({ filePath, alias: "her" });

  // Then: ordering and default remain, only enabled changes, and no SSH seam exists.
  expect(disabled.id).toBe("server-her");
  expect(JSON.parse(await fs.readFile(filePath, "utf-8"))).toMatchObject({
    defaultServerId: "default",
    servers: [{ id: "default", enabled: true }, { id: "server-her", enabled: false }],
  });
});
```

- [ ] **Step 2: Run registry writer test and verify RED**

Run: `npm test -- tests/server/onboarding/registry-writer-disable.test.ts`

Expected: FAIL because `disableServerBySshAlias` does not exist.

- [ ] **Step 3: Implement the smallest registry mutation**

Read using the existing writer seam, find only `mode: "stack"` plus matching `sshAlias`, reject missing/local/already-disabled aliases with typed domain errors, and write formatted JSON with a trailing newline. Do not add default-server restrictions: a disabled default is already handled by `resolveCurrentServerId()` fallback logic.

- [ ] **Step 4: Add failing command behavior tests**

```typescript
it("soft-disables the alias and clears its unavailable state", async () => {
  // Given: /server_del her and a currently unavailable remote server.
  setServerUnavailable(unavailableHer);

  // When: the command runs.
  await serverDeleteCommand(ctx);

  // Then: it delegates once, clears transient state, and makes no SSH management call.
  expect(disableServerBySshAlias).toHaveBeenCalledWith(expect.objectContaining({ alias: "her" }));
  expect(clearServerUnavailable).toHaveBeenCalledWith("server-her");
  expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("her"));
});

it("does not mutate the registry for an omitted alias", async () => {
  // Given: /server_del without an argument.
  // When: the command runs.
  await serverDeleteCommand(emptyArgumentContext);
  // Then: it reports usage and performs no mutation.
  expect(disableServerBySshAlias).not.toHaveBeenCalled();
});
```

- [ ] **Step 5: Run command tests and implement command/i18n registration**

Run: `npm test -- tests/bot/commands/server-delete.test.ts tests/server/onboarding/registry-writer-disable.test.ts`

Expected: FAIL before command implementation; PASS after adding parser, localized reply keys, command constant, and centralized command definition.

- [ ] **Step 6: Extend existing `/servers` test for menu exclusion**

```typescript
it("does not render a soft-disabled server", async () => {
  // Given: the registry returns only enabled servers after a soft disable.
  mocked.getEnabledServers.mockReturnValue([localServer]);

  // When: /servers renders.
  await serversCommand(context);

  // Then: no callback for the disabled remote ID is present.
  expect(JSON.stringify(reply.mock.calls[0]?.[1]?.reply_markup)).not.toContain("server:select:staging");
});
```

- [ ] **Step 7: Run targeted tests and commit**

Run: `npm test -- tests/server/onboarding/registry-writer.test.ts tests/server/onboarding/registry-writer-disable.test.ts tests/bot/commands/server-delete.test.ts tests/bot/commands/servers.test.ts`

Expected: PASS.

Commit:

```bash
git add src/server/onboarding/registry-writer.ts src/bot/commands/server-delete.ts src/bot/commands/constants.ts src/bot/commands/definitions.ts src/i18n tests/server/onboarding/registry-writer-disable.test.ts tests/bot/commands/server-delete.test.ts tests/bot/commands/servers.test.ts
git commit -m "feat(server): soft-disable remote aliases"
```

### Task 3: Retry Coordinator And Management Integration

**Files:**
- Modify: `src/server/management.ts`
- Create: `src/server/availability.ts`
- Modify: `src/i18n/en.ts`, `src/i18n/ru.ts`, `src/i18n/de.ts`, `src/i18n/es.ts`, `src/i18n/fr.ts`, `src/i18n/zh.ts`
- Create: `tests/server/availability.test.ts`
- Modify: `tests/server/management.test.ts`

**Interfaces:**
- Produces `ServerAvailabilityResult = { readonly kind: "success"; readonly result: ServerManagementResult } | { readonly kind: "unavailable"; readonly record: ServerAvailabilityRecord }`.
- Produces `RemoteServerAvailabilityManager.run(server, action, origin)` and `.runService(server, action, serviceName, origin)`.
- Produces `.probe(server)` which performs one status attempt and returns `true` only on success.
- `RemoteServerAvailabilityManager` constructor accepts injected `run`, `runService`, `sleep`, `now`, `getAvailability`, `setUnavailable`, `clearUnavailable`, and `notifyUnavailable` dependencies.

- [ ] **Step 1: Write the retry tests first**

```typescript
it("marks a remote server unavailable after exactly five failed attempts", async () => {
  // Given: five failed SSH management results and a virtual delay function.
  const run = vi.fn().mockResolvedValue({ success: false, error: "Connection timed out" });
  const sleep = vi.fn().mockResolvedValue(undefined);
  const manager = new RemoteServerAvailabilityManager({ run, sleep, now, getAvailability, setUnavailable, clearUnavailable, notifyUnavailable });

  // When: a remote restart runs.
  const result = await manager.run(remoteServer, "restart", origin);

  // Then: it performs five attempts, uses exponential waits, and persists one terminal record.
  expect(result.kind).toBe("unavailable");
  expect(run).toHaveBeenCalledTimes(5);
  expect(sleep).toHaveBeenNthCalledWith(1, 60_000);
  expect(sleep).toHaveBeenNthCalledWith(2, 120_000);
  expect(sleep).toHaveBeenNthCalledWith(3, 240_000);
  expect(sleep).toHaveBeenNthCalledWith(4, 480_000);
  expect(setUnavailable).toHaveBeenCalledTimes(1);
});

it("does not invoke SSH for an already unavailable server", async () => {
  // Given: persisted unavailability.
  getAvailability.mockReturnValue(unavailableRecord);

  // When: a service restart is requested.
  const result = await manager.runService(remoteServer, "restart", "agentmemory", origin);

  // Then: no management call or delay occurs.
  expect(result).toEqual({ kind: "unavailable", record: unavailableRecord });
  expect(runService).not.toHaveBeenCalled();
  expect(sleep).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run availability tests and verify RED**

Run: `npm test -- tests/server/availability.test.ts`

Expected: FAIL because the coordinator does not exist.

- [ ] **Step 3: Expose a single bounded management attempt**

Keep `ServerManagementManager.run()` and `.runService()` behavior intact. Add a narrow method or injected adapter that executes exactly one existing SSH/local stack command using the existing finite `timeoutMs`, returning `ServerManagementResult`. Do not put retry loops in `ServerManagementManager`, because local stacks must not retry and monitor probes require one attempt.

- [ ] **Step 4: Implement the remote-only coordinator**

Use `isRemoteStackServer(server)` internally to bypass coordinator semantics for local/non-stack servers. Deduplicate per server ID with `Map<string, Promise<ServerAvailabilityResult>>`; remove the map entry in `finally`. On final failure, truncate error text to a fixed safe length, merge the notification target without duplicates, persist once, and call the notification dependency once for each newly added target.

- [ ] **Step 5: Add success, concurrency, and probe tests**

```typescript
it("returns the first successful retry without persisting unavailability", async () => {
  // Given: two failures followed by success.
  run.mockResolvedValueOnce(failure).mockResolvedValueOnce(failure).mockResolvedValueOnce(success);

  // When: an operation runs.
  const result = await manager.run(remoteServer, "status", origin);

  // Then: only two waits occur and persisted availability remains clear.
  expect(result).toEqual({ kind: "success", result: success });
  expect(sleep).toHaveBeenCalledTimes(2);
  expect(setUnavailable).not.toHaveBeenCalled();
});

it("shares one retry sequence for concurrent calls to the same server", async () => {
  // Given: a deferred failed attempt and two concurrent restarts.
  // When: both requests enter the coordinator before it resolves.
  const [first, second] = await Promise.all([manager.run(remoteServer, "restart", origin), manager.run(remoteServer, "restart", origin)]);

  // Then: both observe the same terminal result and exactly five SSH calls occur.
  expect(first).toEqual(second);
  expect(run).toHaveBeenCalledTimes(5);
  expect(notifyUnavailable).toHaveBeenCalledTimes(1);
});

it("probes once and clears availability only after success", async () => {
  // Given: an unavailable remote server.
  getAvailability.mockReturnValue(unavailableRecord);
  run.mockResolvedValue(success);

  // When: the monitor probe runs.
  const recovered = await manager.probe(remoteServer);

  // Then: it runs status once and removes persisted state.
  expect(recovered).toBe(true);
  expect(run).toHaveBeenCalledWith(remoteServer, "status");
  expect(clearUnavailable).toHaveBeenCalledWith("staging");
});
```

- [ ] **Step 6: Run management and availability tests and commit**

Run: `npm test -- tests/server/management.test.ts tests/server/availability.test.ts`

Expected: PASS.

Commit:

```bash
git add src/server/management.ts src/server/availability.ts src/i18n tests/server/management.test.ts tests/server/availability.test.ts
git commit -m "feat(server): guard remote SSH availability"
```

### Task 4: Route Lifecycle Commands Through Availability Guard

**Files:**
- Modify: `src/bot/commands/status.ts`
- Modify: `src/bot/commands/opencode-start.ts`
- Modify: `src/bot/commands/opencode-stop.ts`
- Modify: `src/bot/commands/opencode-restart.ts`
- Modify: `src/bot/commands/service.ts`
- Modify: `tests/bot/commands/status.test.ts`
- Modify: `tests/bot/commands/opencode-lifecycle.test.ts`
- Modify: `tests/bot/commands/service.test.ts`

**Interfaces:**
- Consumes the singleton `remoteServerAvailabilityManager` and an origin derived from `getScopeFromContext(ctx)`.
- Commands render `server.unavailable.command_blocked` for `{ kind: "unavailable" }` and do not run their success/error operation afterward.

- [ ] **Step 1: Write failing command-level unavailable tests**

```typescript
it("does not run an unavailable selected stack server", async () => {
  // Given: selected remote server and an availability result marked unavailable.
  mocked.availabilityRun.mockResolvedValue({ kind: "unavailable", record: unavailableRecord });

  // When: /start_oc runs.
  await opencodeStartCommand(ctx);

  // Then: it reports unavailability and no direct management result is rendered as success.
  expect(mocked.availabilityRun).toHaveBeenCalledWith(stagingServer, "start", expect.any(Object));
  expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("unavailable"));
});

it("passes the forum command origin to the status guard", async () => {
  // Given: /status in topic 55.
  // When: the selected server is remote.
  await statusCommand(topicContext);

  // Then: the availability manager receives the group origin needed for General notification routing.
  expect(mocked.availabilityRun).toHaveBeenCalledWith(stagingServer, "status", { chatId: -100, threadId: 55 });
});
```

- [ ] **Step 2: Run command tests and verify RED**

Run: `npm test -- tests/bot/commands/status.test.ts tests/bot/commands/opencode-lifecycle.test.ts tests/bot/commands/service.test.ts`

Expected: FAIL because these commands still call `serverManagementManager` directly.

- [ ] **Step 3: Implement one command adapter at each existing call site**

Resolve server and policy confirmation exactly as before. Inside the existing confirmed/execution function, call the availability singleton. For `kind: "success"`, use `result` in the current rendering path. For `kind: "unavailable"`, reply/edit with localized recovery guidance and return. Keep the `serve` special argument exclusively on the direct local `processManager` path.

- [ ] **Step 4: Add coverage for service, confirmation, and local bypass**

```typescript
it("runs a confirmed production service operation through the availability guard", async () => {
  // Given: a confirmed remote production service operation.
  // When: the confirmation callback is accepted.
  await handleServerConfirmationCallback(callbackContext);

  // Then: the guard receives the original server and service action once.
  expect(mocked.availabilityRunService).toHaveBeenCalledWith(productionServer, "restart", "agentmemory", expect.any(Object));
});

it("keeps local lifecycle operations outside remote retry handling", async () => {
  // Given: selected local stack server.
  mocked.getServer.mockReturnValue(localServer);

  // When: /stop_oc runs.
  await opencodeStopCommand(ctx);

  // Then: existing management execution runs and the remote guard is not used.
  expect(mocked.managementRun).toHaveBeenCalledWith(localServer, "stop");
  expect(mocked.availabilityRun).not.toHaveBeenCalled();
});
```

- [ ] **Step 5: Run command suite and commit**

Run: `npm test -- tests/bot/commands/status.test.ts tests/bot/commands/opencode-lifecycle.test.ts tests/bot/commands/service.test.ts`

Expected: PASS.

Commit:

```bash
git add src/bot/commands/status.ts src/bot/commands/opencode-start.ts src/bot/commands/opencode-stop.ts src/bot/commands/opencode-restart.ts src/bot/commands/service.ts tests/bot/commands/status.test.ts tests/bot/commands/opencode-lifecycle.test.ts tests/bot/commands/service.test.ts
git commit -m "feat(bot): block lifecycle commands for unavailable servers"
```

### Task 5: General-Topic Delivery And Four-Hour Monitor

**Files:**
- Create: `src/server/availability-monitor.ts`
- Modify: `src/bot/index.ts`
- Create: `tests/server/availability-monitor.test.ts`
- Modify: `tests/bot/index.routing.test.ts` only after reconciling its existing uncommitted owner changes

**Interfaces:**
- Produces `RemoteServerAvailabilityMonitor` with `start(): void`, `stop(): void`, and `runOnce(): Promise<void>`.
- Constructor accepts `loadRegistry`, `getUnavailableServerIds`, `probe`, `sendRecovery`, `setInterval`, `clearInterval`, and `intervalMs` dependencies.
- `start()` is idempotent and defaults to `14_400_000` ms.

- [ ] **Step 1: Write monitor tests before implementation**

```typescript
it("probes only enabled unavailable SSH-managed stack servers", async () => {
  // Given: enabled unavailable remote, disabled unavailable remote, and local server.
  loadRegistry.mockResolvedValue(registryWith(remote, disabledRemote, local));
  getUnavailableServerIds.mockReturnValue(["remote", "disabled", "local"]);

  // When: the monitor runs once.
  await monitor.runOnce();

  // Then: only the enabled remote server gets a single status probe.
  expect(probe).toHaveBeenCalledTimes(1);
  expect(probe).toHaveBeenCalledWith(remote);
});

it("starts one four-hour interval and clears it on stop", () => {
  // Given: fake scheduler functions.
  // When: start is called twice, then stop.
  monitor.start();
  monitor.start();
  monitor.stop();

  // Then: it schedules exactly once at four hours and clears the same handle.
  expect(setInterval).toHaveBeenCalledTimes(1);
  expect(setInterval).toHaveBeenCalledWith(expect.any(Function), 14_400_000);
  expect(clearInterval).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run monitor test and verify RED**

Run: `npm test -- tests/server/availability-monitor.test.ts`

Expected: FAIL because the monitor module does not exist.

- [ ] **Step 3: Implement monitor with no retry policy**

Load registry fresh for each run, filter `enabled && mode === "stack" && sshAlias`, call coordinator `.probe()` once per candidate, and send recovery messages only for records cleared by probe. Use persisted `notificationTargets` before removal to notify General/DM targets. Log probe failures at debug and Telegram delivery failures at warn without rethrowing.

- [ ] **Step 4: Add recovery notification test**

```typescript
it("sends recovery to each persisted outage target after a successful probe", async () => {
  // Given: an unavailable record with two deduplicated targets and successful probe.
  getServerAvailability.mockReturnValue(unavailableRecordWithTargets);
  probe.mockResolvedValue({ recovered: true, notificationTargets: unavailableRecordWithTargets.notificationTargets });

  // When: monitoring runs.
  await monitor.runOnce();

  // Then: each original target receives one recovery notification.
  expect(sendRecovery).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 5: Integrate with bot lifecycle without clobbering existing edits**

Before editing `src/bot/index.ts`, inspect the current diff and preserve all unrelated lines. Register `BOT_COMMAND.SERVER_DELETE`, run the monitor start only once during bot lifecycle initialization, and attach monitor stop to the existing shutdown path. If the current uncommitted `index.ts` changes conflict, stop and ask its owner rather than overwriting them.

- [ ] **Step 6: Run monitor and index routing tests and commit**

Run: `npm test -- tests/server/availability-monitor.test.ts tests/bot/index.routing.test.ts`

Expected: PASS.

Commit only after confirming the existing `index.ts` changes are intentional and compatible:

```bash
git add src/server/availability-monitor.ts tests/server/availability-monitor.test.ts
git add src/bot/index.ts tests/bot/index.routing.test.ts
git commit -m "feat(server): monitor remote server recovery"
```

### Task 6: Manual Recovery Through `/server <alias>`

**Files:**
- Modify: `src/bot/commands/server.ts`
- Modify: `src/bot/commands/server-onboarding-menu.ts`
- Modify: `src/i18n/en.ts`, `src/i18n/ru.ts`, `src/i18n/de.ts`, `src/i18n/es.ts`, `src/i18n/fr.ts`, `src/i18n/zh.ts`
- Modify: `tests/bot/commands/server.test.ts`
- Modify: `tests/bot/commands/server-onboarding-menu.test.ts`

**Interfaces:**
- Adds onboarding stage `unavailable_recovery`.
- Adds callback data `server:recover:<serverId>:saved` and `server:recover:<serverId>:onboard`.
- `saved` clears availability only; `onboard` transitions to existing restore selection with `allowUpdate: true` retained in interaction metadata.

- [ ] **Step 1: Write the failing unavailable-alias command test**

```typescript
it("offers recovery instead of restore selection for an unavailable registered alias", async () => {
  // Given: /server her matches a registered unavailable remote server.
  mockedFindServerByAlias.mockResolvedValue(remoteServer);
  mockedGetAvailability.mockReturnValue(unavailableRecord);

  // When: /server her runs.
  await serverCommand(ctx);

  // Then: it creates recovery interaction state and sends two recovery callbacks.
  expect(interactionManager.getSnapshot("chat:101")?.metadata.stage).toBe("unavailable_recovery");
  expect(JSON.stringify(ctx.reply.mock.calls[0]?.[1]?.reply_markup)).toContain("server:recover:server-her:saved");
  expect(JSON.stringify(ctx.reply.mock.calls[0]?.[1]?.reply_markup)).toContain("server:recover:server-her:onboard");
});
```

- [ ] **Step 2: Run onboarding command tests and verify RED**

Run: `npm test -- tests/bot/commands/server.test.ts tests/bot/commands/server-onboarding-menu.test.ts`

Expected: FAIL because the recovery stage and callbacks do not exist.

- [ ] **Step 3: Implement recovery lookup and menu**

Add a registry helper that identifies a remote stack server by alias without exposing mutable registry internals. In `/server`, resolve that registered server before the SSH-config-based onboarding branch. Only show recovery if `getServerAvailability(server.id)` exists; all other aliases retain current behavior.

- [ ] **Step 4: Add callback behavior tests**

```typescript
it("clears saved availability without SSH or registry mutation", async () => {
  // Given: an active unavailable recovery menu.
  startUnavailableRecovery("server-her");

  // When: saved configuration is selected.
  await handleServerOnboardingCallback(savedCallbackContext);

  // Then: availability clears and no restore or addServer call begins.
  expect(clearServerUnavailable).toHaveBeenCalledWith("server-her");
  expect(mockedAddServer).not.toHaveBeenCalled();
});

it("continues onboarding with update enabled", async () => {
  // Given: an active unavailable recovery menu.
  startUnavailableRecovery("server-her");

  // When: re-onboarding is selected.
  await handleServerOnboardingCallback(onboardCallbackContext);

  // Then: restore selection opens with allowUpdate persisted for the final service call.
  expect(interactionManager.getSnapshot(scopeKey)?.metadata.allowUpdate).toBe(true);
});
```

- [ ] **Step 5: Thread `allowUpdate` through onboarding request and verify**

Extend the existing onboarding run params and `addServer` request only with the already-supported `allowUpdate` field. Do not duplicate restore logic. Add a test that completes the path and asserts `addServer` receives `{ allowUpdate: true }`.

- [ ] **Step 6: Run focused onboarding tests and commit**

Run: `npm test -- tests/bot/commands/server.test.ts tests/bot/commands/server-onboarding-menu.test.ts tests/server/onboarding/service.test.ts`

Expected: PASS.

Commit:

```bash
git add src/bot/commands/server.ts src/bot/commands/server-onboarding-menu.ts src/i18n tests/bot/commands/server.test.ts tests/bot/commands/server-onboarding-menu.test.ts
git commit -m "feat(server): recover unavailable aliases"
```

### Task 7: Documentation, Product Status, And Full Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/MULTI_SERVER.md`
- Modify: `docs/MULTI_SERVER_RU.md`
- Modify: `PRODUCT.md`
- Modify: `docs/superpowers/specs/2026-09-03-remote-server-availability-design.md` only if implementation reveals a resolved design inconsistency

- [ ] **Step 1: Write documentation acceptance assertions as a checklist**

Confirm documentation states:

```text
- /server_del <alias> soft-disables only the registry entry and hides it from /servers.
- An unavailable enabled remote server is not the same as a soft-disabled server.
- SSH lifecycle calls retry at most five times with 1, 2, 4, and 8 minute waits.
- The bot reports terminal failure in General and probes unavailable enabled remote servers every four hours.
- /server <alias> offers saved-config recovery or re-onboarding for an unavailable registered alias.
```

- [ ] **Step 2: Update English and Russian operational docs**

Document the command in README and both multi-server guides. Update `PRODUCT.md` command/feature checklists to reflect completed remote-availability handling. Do not document credentials or SSH private-key contents.

- [ ] **Step 3: Run the changed-file size and escape-hatch audit**

Run:

```bash
awk '!/^[[:space:]]*$/ && !/^[[:space:]]*(\/\/|#|--)/' src/server/availability.ts src/server/availability-monitor.ts | wc -l
bun run /root/.agents/skills/programming/scripts/typescript/check-no-excuse-rules.ts src/server/availability.ts src/server/availability-monitor.ts
```

Expected: each new source file is at or below 200 pure LOC where practical; no forbidden TypeScript escape hatch is reported. If a file exceeds 250 pure LOC, stop and split it by responsibility before proceeding.

- [ ] **Step 4: Run complete verification**

Run:

```bash
npm run build
npm run lint
npm test
```

Expected: all commands exit 0. Investigate failures without changing unrelated existing worktree changes.

- [ ] **Step 5: Final behavior review and commit documentation**

Verify these implementation facts before committing:

```text
- One server availability map is owned by settings and no unavailable flag was added to servers.json.
- One retry coordinator owns remote SSH retry/backoff and commands cannot bypass it.
- Disabled servers cannot be automatically re-enabled or probed.
- All recovery messages target persisted General/DM destinations.
- Tests use injected delays/intervals and contain no real multi-minute waits.
```

Commit:

```bash
git add README.md docs/MULTI_SERVER.md docs/MULTI_SERVER_RU.md PRODUCT.md docs/superpowers/specs/2026-09-03-remote-server-availability-design.md
git commit -m "docs(server): document remote availability recovery"
```

## Plan Self-Review

- Spec coverage: Task 1 persists availability and targets; Task 2 implements manual soft-disable; Tasks 3-4 protect all specified lifecycle paths; Task 5 implements General notifications and automatic recovery; Task 6 implements manual `/server` recovery; Task 7 documents and verifies all behavior.
- Test coverage: each requirement has a direct Given/When/Then test, including retry ceiling/intervals, no-SSH blocking, concurrency, disabled-server exclusion, General routing, automatic recovery, and both manual recovery choices.
- Type consistency: all tasks use `ServerAvailabilityRecord`, `RemoteServerAvailabilityManager`, and `ServerAvailabilityResult` defined in Tasks 1 and 3.
- Placeholder scan: no incomplete markers or unspecified implementation/test steps remain.
