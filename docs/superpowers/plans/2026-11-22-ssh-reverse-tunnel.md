# SSH Reverse Tunnel Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the existing home-initiated SSH/API tunnel path and add cross-platform OS-client recovery guidance plus one-minute remote health checks with exponential repeat alerts and per-incident mute.

**Architecture:** Do not change API URL routing, add tunnel metadata, or implement the unfinished `management.mode: "tunnel"`. The home OS process/task manager runs and restarts the SSH client. The existing central `server-monitor` probes servers it already classifies as remote once per minute. First detected DOWN notifies immediately, repeats at 1, 2, 4… minutes capped at 12 hours; the deadline, interval, and mute state live on the existing persisted unavailable-server record. A mute callback suppresses only repeats until UP; recovery is always notified.

**Tech Stack:** Existing TypeScript/Node.js bot, grammY inline callbacks, `settings.json`, `server-monitor`, `@opencode/client`; Windows Task Scheduler/SCM wrapper, Linux system-level service managers, OpenSSH client/server, optional `autossh` for documentation only.

## Global Constraints

- The existing API URL/client/tunnel behavior must remain unchanged; no new `api.transport`, tunnel marker, dependency, or SSH process management in bot code.
- The home computer initiates SSH; no inbound home-router ports. Home OpenCode and central reverse listener remain loopback-only.
- Bot health means actual OpenCode API reachability, not SSH process state.
- Monitor all enabled servers classified as remote by the current `isRemoteServer`; exclude local and disabled servers.
- Probe every 60 seconds. On DOWN detection notify immediately; reminder delay sequence is 1, 2, 4, 8… minutes, capped at 12 hours. Mute is per current outage and persisted. UP always notifies and clears the incident state.
- Reuse existing authorization middleware for callbacks. No new remote command, SSH key, or service-control authority.
- No production provisioning/restart/deploy, merge, push, or release. Feature development remains on branch `docs/ssh-reverse-tunnel`.
- TypeScript changes must follow TDD: demonstrate a failing focused test before implementation.

---

## File Map

- Modify `src/server-monitor/runtime.ts` and `src/server-monitor/types.ts`: one-minute timer, outage transition and due reminders.
- Modify `src/settings/manager.ts`: backward-compatible persistence/clone/sanitize for reminder deadline, next interval, and mute state.
- Modify `src/server-monitor/notifier.ts` and bot callback wiring (prefer a small `src/server-monitor/mute-handler.ts` if it fits existing patterns): DOWN inline button and mute action.
- Modify relevant `src/i18n/*.ts`: localized button and callback responses.
- Tests: `tests/server-monitor/runtime.test.ts`, `tests/server-monitor/notifier.test.ts`, a focused mute-handler test, and existing settings tests covering availability records.
- Modify `docs/ssh-reverse-tunnel/README.md`, `docs/MULTI_SERVER.md`, `docs/MULTI_SERVER_RU.md`, `PRODUCT.md` to distinguish OS client recovery from bot API monitoring and state the cadence/mute behavior.
- Do not modify `src/server/types.ts`, `src/server/registry.ts`, `src/server/client-provider.ts`, or API routing unless investigation proves current behavior insufficient; current user says tunnel connection is already implemented.

## Task 1: Extend persisted outage state compatibly

**Files:**
- Modify: `src/settings/manager.ts`
- Test: existing settings test that loads/saves settings; add a focused case there if needed

**Interfaces:**
- Consumes: existing `ServerAvailabilityRecord` (`serverId`, `unavailableSince`, `lastError`, `notificationTargets`).
- Produces: optional `nextNotificationAt: string`, `notificationIntervalMs: number`, and `notificationsMuted: boolean` fields. Old records without these fields remain valid.

- [ ] **Step 1: Write failing backward-compatibility and round-trip tests.**

Given an old availability record without reminder metadata, when settings load, then the record remains available with defaults/undefined optional fields. Given all reminder fields, when settings are saved and reloaded, then the deadline, interval, and mute flag retain their values and cloned targets are not aliased.

- [ ] **Step 2: Run the focused test and confirm expected failure.**

Run the specific settings test file with the repository Vitest command. Failure must be missing field preservation, not setup/import error.

- [ ] **Step 3: Implement backward-compatible parse/clone.**

Extend `ServerAvailabilityRecord`, `cloneServerAvailabilityRecord`, and `sanitizeServerAvailabilityRecord`. Accept only a parseable timestamp, positive bounded interval up to 12 hours, and boolean mute flag; invalid optional reminder fields should be omitted without discarding the valid legacy outage record.

- [ ] **Step 4: Re-run focused tests.**

Verify old records still load and the new metadata round-trips.

## Task 2: Implement minute probes and exponential reminders

**Files:**
- Modify: `src/server-monitor/runtime.ts`, `src/server-monitor/types.ts`
- Test: `tests/server-monitor/runtime.test.ts`

**Interfaces:**
- Consumes: current remote classification, health check, notifier, and persisted availability callbacks.
- Produces: monitor checks every 60 seconds by default and reports reminder events with the existing health notification shape (or a minimally extended reminder kind if needed).

- [ ] **Step 1: Define narrow injected time/state dependencies.**

Before implementation, adjust runtime deps to expose what the monitor needs: current time, read outage record, persist/update outage record, and clear outage record. Use a small typed interface matching existing `ServerAvailabilityRecord`; preserve testability and avoid a generic storage abstraction.

- [ ] **Step 2: Write failing deterministic tests for DOWN and due timing.**

Given a remote server transitions UP→DOWN, when a check runs, then one DOWN alert is emitted and next reminder is due in one minute. Given later checks before that deadline, then no repeat is emitted. Given the deadline has arrived, then one reminder is emitted and the next delay doubles.

- [ ] **Step 3: Write failing tests for cap and mute.**

Advance controlled time through enough reminders to prove interval never exceeds 12 hours. Given the outage is muted, when reminder deadlines pass, then no repeat is emitted and no further reminder deadline is scheduled.

- [ ] **Step 4: Write failing recovery and server-selection tests.**

Given a muted/unmuted down incident, when health returns, then one UP is emitted and outage state clears. Verify enabled remote servers are checked; local and disabled servers remain excluded; existing biohacking failover detail remains attached only on its established transition.

- [ ] **Step 5: Implement using existing monitor loop.**

Run the monitor at 60,000ms, retaining immediate first check and overlap guard. Use persisted outage data as reminder state, not an in-memory-only map. Avoid duplicate reminder timers/monitor instances. On send failure, do not advance the next deadline as if delivery succeeded; log the failure and retry at the next monitor tick with sanitized context.

- [ ] **Step 6: Run focused runtime tests.**

Run `tests/server-monitor/runtime.test.ts`; verify deterministic schedule, no overlap, and unchanged local/remote selection behavior.

## Task 3: Add DOWN mute button and callback

**Files:**
- Modify: `src/server-monitor/notifier.ts`
- Modify or create: bot callback dispatch / `src/server-monitor/mute-handler.ts`
- Modify: `src/bot/index.ts` only to register the focused callback if necessary
- Tests: `tests/server-monitor/notifier.test.ts` and focused callback test

**Interfaces:**
- Consumes: `ServerHealthNotification` and existing authorized grammY context/settings methods.
- Produces: a DOWN message with one per-server mute callback; callback updates only the current outage's `notificationsMuted`; UP message remains unchanged and button-free.

- [ ] **Step 1: Write failing DOWN/UP keyboard tests.**

Given a DOWN notification, when formatted/sent, then it contains a mute callback with the server ID. Given an UP notification, then it has no mute button.

- [ ] **Step 2: Write failing callback tests.**

Given an active outage and authorized user, when the callback is pressed, then the incident is marked muted and callback query receives a localized acknowledgment. Given no active outage or malformed callback, then no settings mutation occurs and a safe localized response is returned.

- [ ] **Step 3: Implement callback via existing bot authorization path.**

Use the bot's current authorization middleware and callback dispatch conventions. Validate callback data and resolve active server outage before mutation. Do not clear outage state or suppress recovery. Keep callback payload within Telegram's size limits; a short stable callback prefix plus server ID is sufficient.

- [ ] **Step 4: Add localized user-facing strings.**

Add mute button and muted acknowledgment strings in every supported locale file, keeping keys consistent.

- [ ] **Step 5: Run focused notifier/callback/auth tests.**

Run notifier and new callback test files plus existing bot authorization/callback routing tests.

## Task 4: Integrate persisted monitor state and shutdown behavior

**Files:**
- Modify: `src/server-monitor/index.ts`
- Modify: `src/app/start-bot-app.ts` only if startup/shutdown needs change
- Tests: monitor integration/startup tests

**Interfaces:**
- Consumes: runtime persistence callbacks and mute callback from Tasks 1–3.
- Produces: one active monitor on bot start, one-minute interval, first API probe on startup, timer cleared on shutdown.

- [ ] **Step 1: Wire settings read/update/clear methods.**

Connect existing settings manager getters/setters without introducing a second source of truth.

- [ ] **Step 2: Test startup and stop lifecycle.**

Verify monitor performs initial check, schedules 60-second ticks, does not create duplicate timers when started twice, and clears timer on stop.

- [ ] **Step 3: Test persistence across runtime recreation.**

Create an outage, recreate runtime with the same persisted record, and verify the next reminder follows the stored deadline/interval rather than starting over.

## Task 5: Align documentation with actual behavior

**Files:**
- Modify: `docs/ssh-reverse-tunnel/README.md`
- Modify: `docs/MULTI_SERVER.md`, `docs/MULTI_SERVER_RU.md`, `PRODUCT.md`

- [ ] **Step 1: Retain the Windows/Linux OS recovery options.**

Keep Windows Task Scheduler and SCM-wrapper limitations, Linux system service alternatives, and OpenSSH client/server distinction. State that the bot checks API reachability, not SSH process state; no bot-side remote service control exists.

- [ ] **Step 2: Document the exact monitoring contract.**

Specify 60-second checks of currently classified enabled remote servers; immediate DOWN on detection; repeats after 1, 2, 4… minutes capped at 12 hours; per-outage mute until UP; recovery always notified. Clarify that detection latency is up to the polling interval in normal operation and real network/Telegram delays may add more.

- [ ] **Step 3: Keep docs and product checklist aligned.**

Do not claim API routing or tunnel protocol implementation was added by this feature. Keep `management.mode: "tunnel"` marked unsupported. Preserve loopback, host-key, secret, and least-privilege restrictions.

## Task 6: Verify complete change

**Files:**
- Verify all source, tests, docs above.

- [ ] **Step 1: Run focused server monitor, settings, notifier, and callback tests.**

Expected: all focused tests pass, including reminder cap, mute, UP recovery, legacy record compatibility, and authorization.

- [ ] **Step 2: Run full project checks.**

Run:

```bash
npm test
npm run build
npm run lint
git diff --check
```

Expected: all exit zero. Do not claim actual OpenSSH/OS-service runtime unless tested on a controlled target.

- [ ] **Step 3: Review security and changed-path scope.**

Verify callback is behind existing authorization, no secrets were added to settings, no API route/fallback behavior changed, no unsafe SSH example exists, and no unrelated or user work was staged.

- [ ] **Step 4: Report verified versus unverified behavior.**

Separate unit/integration verification from production SSH account, Windows/Linux service execution, actual tunnel, network outage, and Telegram delivery verification.

## Self-review

- Spec coverage: OS manager guidance → Task 5; current tunnel/API path unchanged → global constraints and Task 5; minute checks and alert schedule → Tasks 2 and 4; persistence/restart behavior → Tasks 1, 2, and 4; mute callback/security/localization → Task 3; quality/security review → Task 6.
- Scope excludes transport changes, `management.mode: "tunnel"` implementation, SSH provisioning, and remote service control.
- No dependencies are planned. Reminder timing values are fixed by user approval: polling 60 seconds; first repeat 1 minute; doubling; cap 12 hours.
