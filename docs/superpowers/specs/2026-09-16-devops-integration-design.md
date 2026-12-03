# DevOps & System Health Integration Design Specification

- **Date**: 2026-09-16
- **Status**: Draft (Approved in Brainstorming)
- **Feature**: Telegram DevOps Topic, Watchdog Health Alerts, Multi-Repo Sync & Operations Dashboard
- **Target Repository**: `opencode-telegram-group-topics-bot`
- **External CLI**: `/var/opt/opencode-devops/bin/opencode-devops`

---

## 1. Overview & Goal

The goal of this feature is to turn `opencode-telegram-group-topics-bot` into a unified DevOps command center for all tracked local repositories and the OpenCode stack.

By integrating `/var/opt/opencode-devops`, the bot will:
1. Automatically provision and maintain a dedicated Telegram forum topic: `🛠 DevOps & System Health`.
2. Maintain a live **Pinned Status Dashboard** with instant health metrics (hung processes, repo tasks, GitHub sync status).
3. Provide interactive inline keyboard buttons and bot commands to trigger watchdog checks, task extraction, GitHub Projects v2 sync, and report generation on demand.
4. Periodically monitor processes in the background (default: every 10 minutes) and send alerts only when anomalies or hung processes occur.

---

## 2. Architecture & File Structure

All DevOps functionality will be organized in a dedicated, isolated module `src/devops/`:

```text
src/devops/
├── client.ts         # Wrapper around /var/opt/opencode-devops CLI
├── types.ts          # TypeScript interfaces for CLI outputs, state, and settings
├── topic-manager.ts  # Forum topic provisioning, pinned message management, and recovery
├── scheduler.ts      # Periodic health check and auto-sync runner
├── keyboard.ts       # Inline keyboard definition and callback handlers
└── index.ts          # Main DevopsManager orchestrating startup, commands, and events
```

### 2.1. CLI Client (`src/devops/client.ts`)
- Spawns `/var/opt/opencode-devops/bin/opencode-devops` using Node `child_process.execFile` with configurable timeouts and error handling.
- Supported methods:
  - `getStatus(): Promise<DevopsStatusResult>`: Runs `status --json` to read tracked repos, watchdog state, and last report timestamp.
  - `runWatchdogCheck(): Promise<WatchdogCheckResult>`: Runs `watchdog-check` to detect hung processes (`codegraph`, `lsp-daemon`, `agentmemory-mcp`, `opencode-serve`, stalled prompts).
  - `extractTasks(repo?: string): Promise<TaskExtractResult>`: Runs `extract-tasks --all` (or for specific repo) to parse markdown task files across all repositories.
  - `syncGithub(repo?: string): Promise<GithubSyncResult>`: Runs `sync-github --all` (or for specific repo) to sync tasks to GitHub Issues and Projects v2 boards.
  - `getReport(): Promise<string>`: Runs `report` or reads `/var/opt/opencode-devops/report-latest.md`.

### 2.2. Topic Manager (`src/devops/topic-manager.ts`)
- Thread management:
  - Finds or creates a forum topic `🛠 DevOps & System Health` via `ctx.api.createForumTopic(chatId, "🛠 DevOps & System Health", { icon_custom_emoji_id })`.
  - Persists `threadId` in `settings.json` under `devops.threadId`.
  - Handles thread deletion/re-creation if Telegram returns `400 Bad Request: message thread not found`.
- Pinned status message:
  - Posts initial status card if none exists.
  - Updates the pinned message in-place via `ctx.api.editMessageText` whenever checks or syncs complete.
  - Ensures the message remains pinned via `ctx.api.pinChatMessage`.

### 2.3. Scheduler (`src/devops/scheduler.ts`)
- Background timer running at a configurable interval (default: 10 minutes).
- Executes `runWatchdogCheck()`:
  - If hung processes or warnings are found: sends a notification message into the DevOps topic.
  - If recovered: sends a resolution notification.
  - Updates the pinned dashboard card with latest metrics.
- Debounced execution to prevent overlapping runs if a previous run is still in progress.

### 2.4. Keyboard & Handlers (`src/devops/keyboard.ts`)
- Attached inline keyboard for the pinned dashboard card:
  - `[🔍 Check Watchdog]` -> executes watchdog check immediately and edits status card with feedback.
  - `[🔄 Sync Tasks]` -> triggers task extraction and GitHub sync across repos.
  - `[📊 Full Report]` -> sends the markdown operations summary into the topic.
  - `[⚙️ Toggle Schedule]` -> enables/disables background timer.
- Rate-limited to prevent abuse (minimum 10s cooldown per button).

---

## 3. Telegram Bot Commands & Scope

In `src/bot/commands/definitions.ts`:
- `/devops` - Shows the DevOps dashboard in the current topic or links to the DevOps topic.
- `/devops_check` - Runs watchdog process check.
- `/devops_sync` - Runs multi-repo task extraction and GitHub sync.
- `/devops_report` - Generates and displays the latest operations report.

All commands and notifications are localized using `i18n` with keys under `devops.*`.

---

## 4. Error Handling & Safety

1. **Failure Isolation**: CLI failures or missing paths in `/var/opt/opencode-devops` are caught gracefully and logged with `logger.error("[DevOps] ...")`. They will never crash the bot.
2. **Path Verification**: Checks for binary existence at `/var/opt/opencode-devops/bin/opencode-devops`. If missing, logs a warning and disables the scheduler.
3. **No Direct Stack Mutations**: This integration diagnoses, audits, and syncs tasks. It does not restart or kill arbitrary system services without explicit approval, aligning with safety guidelines.

---

## 5. Verification Plan

1. **Unit Tests**:
   - `tests/devops/client.test.ts`: Mock child_process and verify command invocations and JSON parsing.
   - `tests/devops/topic-manager.test.ts`: Verify topic discovery, creation, pin update, and error recovery.
   - `tests/devops/scheduler.test.ts`: Test periodic timer execution, debouncing, and alert routing.
2. **Build & Lint**:
   - `npm run lint` and `npm run build` must pass cleanly with 0 TypeScript errors.
3. **Integration Verification**:
   - Run `npm test` verifying all suites pass.

---

## 6. Alert Outbox Consumer Contract

- Event `created_at` must be strict RFC 3339 UTC (`YYYY-MM-DDTHH:MM:SS[.fraction]Z`) with a valid calendar date. Offsets and non-strict ISO forms are rejected.
- Event `pid` must be `null` or an integer in `1..4194304`.
- Event `id` must be 64 lowercase hex characters. The consumer keeps at most 200 delivered ids, evicting the oldest first.
- **Producer contract gap:** rows carry no `signature` or other recomputable field, so the consumer cannot verify that `id` is the SHA-256 of the row. It validates only the format. The producer must add a signature or another recomputable field before the consumer can check it.
- The cursor state file is created with mode `0o600` at creation time.
- If the cursor file is missing, the consumer initializes it to the end of the outbox and delivers nothing from existing rows. If the cursor is corrupt, it is renamed to `<cursor>.corrupt` and initialized the same way.
- At most 10 alerts are sent per tick; remaining rows are delivered on subsequent ticks.
