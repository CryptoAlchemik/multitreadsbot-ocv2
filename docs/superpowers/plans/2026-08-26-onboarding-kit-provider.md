# OnboardingKitProvider Wizard Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route server onboarding restore execution through the external backup-stack `server-restore-wizard.mjs` JSONL contract instead of invoking `bootstrap-restore.sh` directly from the bot.

**Architecture:** The Telegram bot remains the UI/orchestration layer: SSH alias setup, Telegram prompts, progress delivery, remote bot mode, stack status, and `servers.json` registration. The backup-stack repository remains the restore authority: installed-stack detection, config archive selection or credential prompting, preview, pre-restore backup, removal of deselected installed components, bootstrap execution, event log, and restore report. `OnboardingKitProvider` is the typed port between the bot and the external wizard CLI.

**Tech Stack:** TypeScript 5.x + Vitest in `opencode-telegram-group-topics-bot`; Node.js ESM scripts + `node:test` in `opencode-stack-backup`; no new runtime dependencies.

## Global Constraints

- Do not vendor or move `opencode-stack-backup` into the bot repository.
- Do not duplicate component selection, archive selection, installed-stack detection, preview, removal, or pre-restore backup logic in the bot.
- Preserve the current Telegram UX: component checkbox menu, Git sync toggle, remote bot mode prompt, and `ProgressThrottler` batched log delivery.
- Preserve the current terminal wizard UX unless `--jsonl-stdout` is explicitly passed.
- `bootstrap-restore.sh` is an internal backup-stack implementation detail; the bot must use `server-restore-wizard.mjs` via `OnboardingKitProvider`.

---

## Current Flow

`src/bot/commands/server.ts` starts `/server` onboarding, validates alias/IP/key, then calls `sendRestoreSelectionMenu()` from `src/bot/commands/server-onboarding-menu.ts`. That menu currently builds a `restore-selection.json` and asks for remote bot mode. `runOnboarding()` calls `addServer()` and streams progress through `createProgressThrottler()`.

`src/server/onboarding/service.ts` previously synchronized `/var/opt/opencode-stack-backup`, copied the selected config archive and age identity, then invoked `bootstrap-restore.sh` directly over SSH. That bypassed `scripts/server-restore-wizard.mjs`, so installed-stack detection, config archive selection/prompting, preview, pre-restore backup, and report generation were not the bot's integration contract.

`/var/opt/opencode-stack-backup/scripts/server-restore-wizard.mjs` is now the correct boundary. It detects installed components, resolves config credentials, computes preview, creates pre-restore backups before mutations, runs bootstrap internally, writes `events.jsonl`, and writes `report.md`.

## Target Flow

```text
Telegram /server flow
  -> server-onboarding-menu.ts writes restore-selection.json
  -> addServer()
  -> sync restore kit and credentials to remote host
  -> OnboardingKitProvider.runWizard()
  -> ssh <alias> "cd <kitDir> && node scripts/server-restore-wizard.mjs --jsonl-stdout --yes ..."
  -> parse JSONL WizardEvent lines
  -> formatWizardEvent()
  -> ProgressThrottler
  -> remote bot mode / stack status / servers.json registration
```

## Implemented Contract

### Backup-stack CLI

`scripts/server-restore-wizard.mjs` supports opt-in JSONL streaming:

```bash
node scripts/server-restore-wizard.mjs \
  --jsonl-stdout \
  --yes \
  --selection /var/opt/opencode-stack-backup/restore-selection.json \
  --credentials /var/opt/opencode-stack-configs.tar.age \
  --alias her \
  --identity /root/opencode-stack-age-key.txt \
  --git \
  --dry-run
```

Without `--jsonl-stdout`, the wizard keeps human terminal output such as `install: ...`, `remove: ...`, and `report: ...`.

JSONL event shape:

```json
{"ts":"2026-08-26T00:00:00.000Z","status":"ok","action":"inventory","detail":"components: 2"}
```

Known actions include `inventory`, `backup`, `backup-dry-run`, `install`, `update`, `remove`, `skip`, `remove-dry-run`, `bootstrap-output`, `restore-dry-run`, and `report`.

### Bot Provider

`src/server/onboarding/kit-provider.ts` exports:

```typescript
export interface WizardEvent {
  readonly ts: string;
  readonly status: "ok" | "skipped" | "failed";
  readonly action: string;
  readonly detail?: string;
  readonly component?: string;
}

export interface RunWizardOptions {
  readonly sshAlias: string;
  readonly selectionPath: string;
  readonly credentialsPath: string;
  readonly identityPath?: string;
  readonly dryRun: boolean;
  readonly serverAlias?: string;
  readonly useGit?: boolean;
}

export interface OnboardingKitProvider {
  runWizard(
    executor: CommandExecutor,
    options: RunWizardOptions,
    onEvent: (event: WizardEvent) => void | Promise<void>,
  ): Promise<WizardResult>;
}
```

`DefaultOnboardingKitProvider` builds and runs the SSH wizard command, parses valid JSONL lines from stdout/stderr chunks, ignores malformed human lines, and returns all parsed events. `formatWizardEvent()` maps structured wizard events back to the existing progress text stream.

## Task Checklist

### Task 1: Backup-stack Wizard JSONL Mode

**Files:**
- Modify: `/var/opt/opencode-stack-backup/scripts/server-restore-wizard.mjs`
- Create: `/var/opt/opencode-stack-backup/tests/server-restore-wizard-jsonl.test.mjs`

**Expected Result:** `--jsonl-stdout` streams parseable JSONL events and default stdout remains human-readable.

- [x] Write failing `node:test` coverage for JSONL mode and unchanged default output.
- [x] Add `--jsonl-stdout` flag.
- [x] Emit JSONL events for inventory, preview actions, remove/remove-dry-run, bootstrap output, dry-run restore, and report.
- [x] Preserve existing terminal output when the flag is absent.
- [x] Pass through `--identity` and `--git` to `bootstrap-restore.sh` from the wizard.
- [x] Run `node --test tests/server-restore-wizard-jsonl.test.mjs tests/server-restore-wizard.test.mjs`.

### Task 2: Bot Provider Port

**Files:**
- Create: `src/server/onboarding/kit-provider.ts`
- Create: `tests/server/onboarding/kit-provider.test.ts`

**Expected Result:** Provider invokes `server-restore-wizard.mjs --jsonl-stdout --yes`, parses typed events, and formats them for existing progress streaming.

- [x] Write failing Vitest coverage for command construction, JSONL parsing, malformed line tolerance, failure result, and formatter behavior.
- [x] Implement `WizardEvent`, `RunWizardOptions`, `WizardResult`, and `OnboardingKitProvider`.
- [x] Implement `DefaultOnboardingKitProvider` around `CommandExecutor.execFile("ssh", ...)`.
- [x] Implement `formatWizardEvent()`.
- [x] Run `npm test -- tests/server/onboarding/kit-provider.test.ts`.

### Task 3: Route addServer Through Provider

**Files:**
- Modify: `src/server/onboarding/service.ts`
- Modify: `tests/server/onboarding/service.test.ts`

**Expected Result:** `addServer()` no longer builds or runs `bootstrap-restore.sh` directly. It synchronizes the kit, calls `kitProvider.runWizard()`, forwards formatted wizard events to `onProgress`, then continues existing remote bot / remote stack / registry write flow.

- [x] Update service tests to inject a mock `OnboardingKitProvider`.
- [x] Assert direct executor calls no longer include `bootstrap-restore.sh`.
- [x] Assert wizard options include `sshAlias`, remote selection path, credentials path, age identity, Git toggle, dry-run flag, and server alias.
- [x] Assert wizard events are forwarded as `restore:*` progress events.
- [x] Replace direct restore execution in `service.ts` with `kitProvider.runWizard()`.
- [x] Run `npm test -- tests/server/onboarding/service.test.ts tests/server/onboarding/kit-provider.test.ts`.

### Task 4: Verification

**Files:**
- No new implementation files.

**Expected Result:** Both repositories keep their targeted tests green; bot TypeScript build/lint and full suite remain green unless blocked by pre-existing local dirty state.

- [ ] Run backup-stack targeted tests.
- [ ] Run bot `npm run build`.
- [ ] Run bot `npm run lint`.
- [ ] Run bot targeted onboarding tests.
- [ ] Run bot full `npm test` if time/tooling permits.

## Notes For Future Work

- Add a `KIT_API.json` or `--version --json` command in backup-stack so `OnboardingKitProvider.detect()` can validate capability level before restore.
- Add Telegram guided install/use-path flow for missing kit directory as a separate feature.
- Consider attaching wizard `report.md` to Telegram after `report` event once remote report retrieval is defined.
