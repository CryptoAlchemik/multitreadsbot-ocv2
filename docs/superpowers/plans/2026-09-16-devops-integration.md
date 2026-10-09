# DevOps & System Health Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate `/var/opt/opencode-devops` into `opencode-telegram-group-topics-bot` to provide a dedicated Telegram forum topic (`🛠 DevOps & System Health`), a pinned live operations dashboard card, interactive inline action buttons, bot commands (`/devops`, `/devops_check`, `/devops_sync`, `/devops_report`), and background watchdog health monitoring.

**Architecture:** A modular subsystem in `src/devops/` comprising `DevopsCliClient` (CLI execution & JSON parsing), `DevopsTopicManager` (Telegram forum topic lifecycle & pinned message updates), `DevopsScheduler` (recurring watchdog checks & alert dispatch), and `DevopsKeyboard` (inline button actions). Registered into main bot lifecycle and command definitions.

**Tech Stack:** TypeScript strict mode, grammY, `@grammyjs/menu`, Node.js `child_process.execFile`, Vitest.

## Global Constraints
- Target external CLI binary: `/var/opt/opencode-devops/bin/opencode-devops`
- Target working directory for devops operations: `/var/opt/opencode-devops`
- Use custom `logger` (`src/utils/logger.ts`) for all logging (debug/info/warn/error), never raw `console.log`
- User-facing text must use i18n (`src/i18n/`) or localized message formatters
- No automatic stack mutations or process restarts without explicit user confirmation
- Strict TypeScript: no `any`, no type error suppression (`@ts-ignore`)

---

### Task 1: DevOps Types & Settings Schema

**Files:**
- Create: `src/devops/types.ts`
- Modify: `src/settings/types.ts`
- Modify: `src/settings/manager.ts`
- Test: `tests/devops/settings.test.ts`

**Interfaces:**
- Produces: `DevopsSettings`, `DevopsStatusResult`, `WatchdogCheckResult`, `TaskExtractResult`, `GithubSyncResult`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SettingsManager } from "../../src/settings/manager.js";
import fs from "node:fs/promises";
import path from "node:path";

describe("Devops Settings", () => {
  const testSettingsPath = path.join(process.cwd(), "tmp-test-settings-devops.json");

  beforeEach(async () => {
    await fs.rm(testSettingsPath, { force: true });
  });

  afterEach(async () => {
    await fs.rm(testSettingsPath, { force: true });
  });

  it("initializes with default devops settings", async () => {
    const manager = new SettingsManager(testSettingsPath);
    await manager.load();
    const settings = manager.getDevopsSettings();
    expect(settings).toBeDefined();
    expect(settings.enabled).toBe(true);
    expect(settings.checkIntervalMinutes).toBe(10);
    expect(settings.threadId).toBeUndefined();
  });

  it("updates devops thread ID", async () => {
    const manager = new SettingsManager(testSettingsPath);
    await manager.load();
    await manager.setDevopsThreadId(12345);
    expect(manager.getDevopsSettings().threadId).toBe(12345);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/devops/settings.test.ts`
Expected: FAIL (method `getDevopsSettings` not found)

- [ ] **Step 3: Implement `src/devops/types.ts` and update settings**

Define `DevopsSettings` and status interfaces in `src/devops/types.ts`:
```typescript
export interface DevopsSettings {
  enabled: boolean;
  checkIntervalMinutes: number;
  threadId?: number;
  pinnedMessageId?: number;
  cliPath?: string;
  cwd?: string;
}

export interface WatchdogProcessInfo {
  pid: number;
  comm: string;
  rssMb: number;
  cpuPercent: number;
  hungReason?: string;
}

export interface WatchdogCheckResult {
  healthy: boolean;
  timestamp: string;
  hungProcesses: WatchdogProcessInfo[];
  stalledPrompts: string[];
  rawOutput: string;
}

export interface DevopsStatusResult {
  trackedRepositoriesCount: number;
  watchdogActive: boolean;
  lastReportTimestamp?: string;
  rawOutput: string;
}

export interface TaskExtractResult {
  totalTasksFound: number;
  repositories: Record<string, number>;
  rawOutput: string;
}

export interface GithubSyncResult {
  syncedTasksCount: number;
  errors: string[];
  rawOutput: string;
}
```

Add `devops` field to `Settings` in `src/settings/types.ts` and helper methods in `src/settings/manager.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/devops/settings.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/devops/types.ts src/settings/ tests/devops/settings.test.ts
git commit -m "feat(devops): add devops settings schema and interfaces"
```

---

### Task 2: Devops CLI Client

**Files:**
- Create: `src/devops/client.ts`
- Test: `tests/devops/client.test.ts`

**Interfaces:**
- Consumes: `DevopsSettings`, `WatchdogCheckResult`, `DevopsStatusResult`, `TaskExtractResult`, `GithubSyncResult`
- Produces: `DevopsCliClient` class with methods `status()`, `runWatchdogCheck()`, `extractTasks()`, `syncGithub()`, `getReport()`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DevopsCliClient } from "../../src/devops/client.js";
import * as childProcess from "node:child_process";

vi.mock("node:child_process");

describe("DevopsCliClient", () => {
  let client: DevopsCliClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new DevopsCliClient({
      cliPath: "/var/opt/opencode-devops/bin/opencode-devops",
      cwd: "/var/opt/opencode-devops",
    });
  });

  it("parses healthy watchdog output", async () => {
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, "[watchdog] ALL HEALTHY: 0 hung processes detected\n", "");
      return {} as any;
    });

    const result = await client.runWatchdogCheck();
    expect(result.healthy).toBe(true);
    expect(result.hungProcesses).toHaveLength(0);
  });

  it("detects hung process in watchdog output", async () => {
    const sampleOutput = `
[watchdog] WARNING: 1 hung processes detected
PID 41234: codegraph (RSS: 1200MB, CPU: 99.8%) - hung over 300s
`;
    vi.spyOn(childProcess, "execFile").mockImplementation((_cmd, _args, _options, callback: any) => {
      callback(null, sampleOutput, "");
      return {} as any;
    });

    const result = await client.runWatchdogCheck();
    expect(result.healthy).toBe(false);
    expect(result.hungProcesses.length).toBeGreaterThan(0);
    expect(result.hungProcesses[0].comm).toBe("codegraph");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/devops/client.test.ts`
Expected: FAIL (DevopsCliClient not found)

- [ ] **Step 3: Implement `src/devops/client.ts`**

Implement `DevopsCliClient` with proper timeout (60s), stdout buffering, and regex/JSON parsing for status, watchdog, extract, and sync commands.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/devops/client.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/devops/client.ts tests/devops/client.test.ts
git commit -m "feat(devops): implement devops cli execution wrapper"
```

---

### Task 3: Devops Topic & Pinned Card Manager

**Files:**
- Create: `src/devops/topic-manager.ts`
- Create: `src/devops/formatter.ts`
- Test: `tests/devops/topic-manager.test.ts`

**Interfaces:**
- Consumes: `DevopsCliClient`, `DevopsSettings`, `SettingsManager`
- Produces: `DevopsTopicManager` (`ensureTopicExists()`, `updatePinnedDashboard()`, `sendAlert()`)

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DevopsTopicManager } from "../../src/devops/topic-manager.js";

describe("DevopsTopicManager", () => {
  let mockApi: any;
  let mockSettingsManager: any;
  let topicManager: DevopsTopicManager;

  beforeEach(() => {
    mockApi = {
      createForumTopic: vi.fn().mockResolvedValue({ message_thread_id: 888 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 101 }),
      pinChatMessage: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue(true),
    };
    mockSettingsManager = {
      getDevopsSettings: vi.fn().mockReturnValue({ threadId: undefined, pinnedMessageId: undefined }),
      setDevopsThreadId: vi.fn().mockResolvedValue(undefined),
      setDevopsPinnedMessageId: vi.fn().mockResolvedValue(undefined),
    };
    topicManager = new DevopsTopicManager(mockApi, -100123456789, mockSettingsManager);
  });

  it("creates forum topic when none stored", async () => {
    const threadId = await topicManager.ensureTopicExists();
    expect(threadId).toBe(888);
    expect(mockApi.createForumTopic).toHaveBeenCalledWith(-100123456789, "🛠 DevOps & System Health");
    expect(mockSettingsManager.setDevopsThreadId).toHaveBeenCalledWith(888);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/devops/topic-manager.test.ts`
Expected: FAIL (DevopsTopicManager not found)

- [ ] **Step 3: Implement `src/devops/formatter.ts` and `src/devops/topic-manager.ts`**

`formatter.ts` produces clean Telegram MarkdownV2 or HTML status cards and alert messages.
`topicManager.ts` implements topic creation, pin persistence, and recovery if a thread was deleted.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/devops/topic-manager.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/devops/formatter.ts src/devops/topic-manager.ts tests/devops/topic-manager.test.ts
git commit -m "feat(devops): add devops forum topic and pinned dashboard manager"
```

---

### Task 4: Devops Scheduler & Background Health Checks

**Files:**
- Create: `src/devops/scheduler.ts`
- Test: `tests/devops/scheduler.test.ts`

**Interfaces:**
- Consumes: `DevopsCliClient`, `DevopsTopicManager`, `DevopsSettings`
- Produces: `DevopsScheduler` (`start()`, `stop()`, `triggerCheckNow()`)

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DevopsScheduler } from "../../src/devops/scheduler.js";

describe("DevopsScheduler", () => {
  let mockClient: any;
  let mockTopicManager: any;
  let scheduler: DevopsScheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    mockClient = {
      runWatchdogCheck: vi.fn().mockResolvedValue({ healthy: true, hungProcesses: [] }),
      getStatus: vi.fn().mockResolvedValue({ trackedRepositoriesCount: 9, watchdogActive: true }),
    };
    mockTopicManager = {
      updatePinnedDashboard: vi.fn().mockResolvedValue(true),
      sendAlert: vi.fn().mockResolvedValue(true),
    };
    scheduler = new DevopsScheduler(mockClient, mockTopicManager, { intervalMinutes: 10 });
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
  });

  it("runs check immediately on manual trigger", async () => {
    await scheduler.triggerCheckNow();
    expect(mockClient.runWatchdogCheck).toHaveBeenCalled();
    expect(mockTopicManager.updatePinnedDashboard).toHaveBeenCalled();
  });

  it("triggers alert when watchdog reports hung processes", async () => {
    mockClient.runWatchdogCheck.mockResolvedValueOnce({
      healthy: false,
      hungProcesses: [{ pid: 123, comm: "codegraph" }],
    });

    await scheduler.triggerCheckNow();
    expect(mockTopicManager.sendAlert).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/devops/scheduler.test.ts`
Expected: FAIL (DevopsScheduler not found)

- [ ] **Step 3: Implement `src/devops/scheduler.ts`**

Implement timer loop with debouncing (no concurrent runs) and recovery notifications when an alert condition clears.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/devops/scheduler.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/devops/scheduler.ts tests/devops/scheduler.test.ts
git commit -m "feat(devops): implement watchdog background scheduler and alerting"
```

---

### Task 5: Interactive Inline Keyboard & Bot Commands

**Files:**
- Create: `src/devops/keyboard.ts`
- Modify: `src/bot/commands/definitions.ts`
- Create: `src/bot/commands/devops.ts`
- Modify: `src/bot/commands/index.ts`
- Test: `tests/devops/commands.test.ts`

**Interfaces:**
- Produces: Commands `/devops`, `/devops_check`, `/devops_sync`, `/devops_report`, and callback handlers for dashboard buttons.

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from "vitest";
import { COMMAND_DEFINITIONS } from "../../src/bot/commands/definitions.js";

describe("Devops Commands Definitions", () => {
  it("registers devops commands", () => {
    const commands = COMMAND_DEFINITIONS.map(c => c.command);
    expect(commands).toContain("devops");
    expect(commands).toContain("devops_check");
    expect(commands).toContain("devops_sync");
    expect(commands).toContain("devops_report");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/devops/commands.test.ts`
Expected: FAIL (devops commands not in COMMAND_DEFINITIONS)

- [ ] **Step 3: Implement command definitions, handlers, and inline keyboard**

- Add command definitions in `src/bot/commands/definitions.ts`.
- Implement `src/devops/keyboard.ts` providing buttons: `[🔍 Check Watchdog]`, `[🔄 Sync Tasks]`, `[📊 Full Report]`.
- Implement `src/bot/commands/devops.ts` linking to or displaying the dashboard.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/devops/commands.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/bot/commands/ src/devops/keyboard.ts tests/devops/commands.test.ts
git commit -m "feat(devops): add devops commands and interactive inline keyboard"
```

---

### Task 6: Bot Lifecycle Wiring & End-to-End Verification

**Files:**
- Modify: `src/bot/index.ts`
- Modify: `src/index.ts`
- Modify: `PRODUCT.md`
- Test: `tests/devops/integration.test.ts`

- [ ] **Step 1: Wire DevopsManager into Bot startup & shutdown**

In `src/bot/index.ts`:
Initialize `DevopsManager` during bot startup if group topics mode is active, start scheduler, register command and callback query listeners, and shut down gracefully in `stop()`.

- [ ] **Step 2: Run full build, lint, and test suite**

```bash
npm run lint
npm run build
npm test
```
Expected: All suites PASS with 0 lint and 0 build errors.

- [ ] **Step 3: Update `PRODUCT.md`**

Add DevOps & System Health integration section and mark completed tasks.

- [ ] **Step 4: Commit**

```bash
git add src/bot/index.ts src/index.ts PRODUCT.md
git commit -m "feat(devops): wire devops subsystem into bot lifecycle"
```
