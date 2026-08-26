# Server Onboarding Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a shared server onboarding pipeline that can add a new OpenCode server from CLI or Telegram using an IP address and SSH key path.

**Architecture:** Add a focused `src/server/onboarding/` domain service that validates inputs, derives server config fields, runs remote SSH/restore commands through an injectable executor, and writes `servers.json`. CLI and Telegram command handlers remain thin wrappers around this service.

**Tech Stack:** TypeScript 5.x, Node.js 20+, grammY, Vitest, existing `servers.json` registry format, external `/var/opt/opencode-stack-backup/bootstrap-restore.sh` restore kit.

## Global Constraints

- Code, identifiers, comments, and in-code documentation must be in English.
- User-facing Telegram messages must be localized through i18n.
- Use TypeScript strict mode and avoid `any`.
- Use TDD: write each failing test first and verify it fails before implementation.
- Do not store SSH private key contents in `servers.json`.
- Do not print secrets or private key contents.
- Do not replace `/servers`; it remains the server selection UI.
- Remote data-plane servers must keep `TELEGRAM_BOT_ENABLED="0"` to avoid Telegram `getUpdates` conflicts.
- Treat `/var/opt/opencode-stack-backup/bootstrap-restore.sh` as the external restore contract.
- After code changes, run `npm run build`, `npm run lint`, and `npm test`.

---

## File Structure

- Create `src/server/onboarding/types.ts`: typed request/result/stage definitions used by CLI and Telegram.
- Create `src/server/onboarding/derive.ts`: pure helpers for IP parsing, server id, SSH host, env var, and default config generation.
- Create `src/server/onboarding/registry-writer.ts`: create/update `servers.json` without leaking SSH key material.
- Create `src/server/onboarding/executor.ts`: command executor interface and default `execFile` implementation.
- Create `src/server/onboarding/service.ts`: orchestrates validation, SSH probe, remote restore, remote safety config, status probe, and registry mutation.
- Modify `src/cli/args.ts`: parse `server add <ip> --key <path> [--name <name>] [--id <id>] [--dry-run]`.
- Modify `src/cli.ts`: dispatch parsed server-add command to onboarding service.
- Create `src/bot/commands/server.ts`: Telegram `/server <ip>` command and key-path reply handler.
- Modify `src/bot/commands/constants.ts`: keep `SERVER` command constant and include it where needed.
- Modify `src/bot/commands/definitions.ts`: expose `/server` in Telegram command list with localized description.
- Modify `src/bot/index.ts`: register `/server` and route text replies to the onboarding interaction handler.
- Modify i18n files under `src/i18n/`: add command description and server-onboarding messages.
- Add tests under `tests/server/onboarding/`, `tests/cli/`, and `tests/bot/commands/`.
- Update `docs/MULTI_SERVER_RU.md` and/or `docs/MULTI_SERVER.md` with the new automated path.

---

### Task 1: Onboarding Types And Derivation Helpers

**Files:**
- Create: `src/server/onboarding/types.ts`
- Create: `src/server/onboarding/derive.ts`
- Test: `tests/server/onboarding/derive.test.ts`

**Interfaces:**
- Produces: `parseServerIp(value: string): ServerIp | null`
- Produces: `deriveServerOnboardingDefaults(input: ServerOnboardingDefaultsInput): ServerOnboardingDefaults`
- Produces: `createServerConfigFromDefaults(defaults: ServerOnboardingDefaults): ServerConfig`

- [ ] **Step 1: Write the failing test**

Add `tests/server/onboarding/derive.test.ts`:

```typescript
import { describe, expect, test } from "vitest";
import {
  createServerConfigFromDefaults,
  deriveServerOnboardingDefaults,
  parseServerIp,
} from "../../../src/server/onboarding/derive.js";

describe("server onboarding derivation", () => {
  test("parses IPv4 addresses and rejects invalid input", () => {
    expect(parseServerIp("203.0.113.10")).toBe("203.0.113.10");
    expect(parseServerIp(" 203.0.113.10 ")).toBe("203.0.113.10");
    expect(parseServerIp("999.0.113.10")).toBeNull();
    expect(parseServerIp("example.com")).toBeNull();
  });

  test("derives stable config defaults from an IP address", () => {
    const defaults = deriveServerOnboardingDefaults({ ip: "203.0.113.10" });

    expect(defaults).toEqual({
      ip: "203.0.113.10",
      serverId: "server-203-0-113-10",
      serverName: "OpenCode 203.0.113.10",
      sshHost: "opencode-203-0-113-10",
      apiUrl: "https://203.0.113.10",
      passwordEnv: "OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD",
      stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
    });
  });

  test("allows explicit server id and name overrides", () => {
    const defaults = deriveServerOnboardingDefaults({
      ip: "203.0.113.10",
      serverId: "prod-eu-1",
      serverName: "Prod EU 1",
    });

    expect(defaults.serverId).toBe("prod-eu-1");
    expect(defaults.serverName).toBe("Prod EU 1");
    expect(defaults.passwordEnv).toBe("OPENCODE_SERVER_PROD_EU_1_PASSWORD");
  });

  test("creates a server registry config without SSH key material", () => {
    const config = createServerConfigFromDefaults(
      deriveServerOnboardingDefaults({ ip: "203.0.113.10" }),
    );

    expect(config).toEqual({
      id: "server-203-0-113-10",
      name: "OpenCode 203.0.113.10",
      enabled: true,
      api: {
        url: "https://203.0.113.10",
        username: "opencode",
        passwordEnv: "OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD",
      },
      management: {
        mode: "stack",
        sshHost: "opencode-203-0-113-10",
        stackScript: "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
        statusFormat: "json",
      },
      policy: {
        requiresConfirmation: true,
        protectedActions: ["prompt", "stop", "restart", "service"],
      },
    });
    expect(JSON.stringify(config)).not.toContain("ssh");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/server/onboarding/derive.test.ts`

Expected: FAIL because `src/server/onboarding/derive.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/server/onboarding/types.ts`:

```typescript
import type { ServerConfig } from "../types.js";

export type ServerIp = string & { readonly __brand: "ServerIp" };

export type ServerOnboardingFailureStage =
  | "invalid_input"
  | "ssh_key_missing"
  | "ssh_connection_failed"
  | "restore_failed"
  | "remote_stack_failed"
  | "config_write_failed";

export interface ServerOnboardingDefaultsInput {
  readonly ip: ServerIp | string;
  readonly serverId?: string;
  readonly serverName?: string;
}

export interface ServerOnboardingDefaults {
  readonly ip: ServerIp;
  readonly serverId: string;
  readonly serverName: string;
  readonly sshHost: string;
  readonly apiUrl: string;
  readonly passwordEnv: string;
  readonly stackScript: string;
}

export interface AddServerRequest {
  readonly ip: string;
  readonly sshKeyPath: string;
  readonly serverId?: string;
  readonly serverName?: string;
  readonly dryRun?: boolean;
  readonly allowUpdate?: boolean;
}

export interface AddServerSuccess {
  readonly success: true;
  readonly server: ServerConfig;
  readonly passwordEnv: string;
  readonly dryRun: boolean;
}

export interface AddServerFailure {
  readonly success: false;
  readonly stage: ServerOnboardingFailureStage;
  readonly error: string;
}

export type AddServerResult = AddServerSuccess | AddServerFailure;
```

Create `src/server/onboarding/derive.ts`:

```typescript
import type { ServerConfig } from "../types.js";
import type {
  ServerIp,
  ServerOnboardingDefaults,
  ServerOnboardingDefaultsInput,
} from "./types.js";

const DEFAULT_STACK_SCRIPT = "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh";

export function parseServerIp(value: string): ServerIp | null {
  const trimmed = value.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const valid = parts.every((part) => {
    if (!/^\d+$/.test(part)) {
      return false;
    }
    const octet = Number.parseInt(part, 10);
    return octet >= 0 && octet <= 255 && String(octet) === part;
  });
  return valid ? (trimmed as ServerIp) : null;
}

function sanitizeIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function toEnvIdentifier(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export function deriveServerOnboardingDefaults(
  input: ServerOnboardingDefaultsInput,
): ServerOnboardingDefaults {
  const ip = typeof input.ip === "string" ? parseServerIp(input.ip) : input.ip;
  if (!ip) {
    throw new Error(`Invalid server IP: ${input.ip}`);
  }
  const serverId = input.serverId?.trim() || `server-${ip.replace(/\./g, "-")}`;
  const safeServerId = sanitizeIdentifier(serverId);
  return {
    ip,
    serverId: safeServerId,
    serverName: input.serverName?.trim() || `OpenCode ${ip}`,
    sshHost: `opencode-${ip.replace(/\./g, "-")}`,
    apiUrl: `https://${ip}`,
    passwordEnv: `OPENCODE_SERVER_${toEnvIdentifier(safeServerId)}_PASSWORD`,
    stackScript: process.env.SERVER_ONBOARDING_REMOTE_STACK_SCRIPT ?? DEFAULT_STACK_SCRIPT,
  };
}

export function createServerConfigFromDefaults(defaults: ServerOnboardingDefaults): ServerConfig {
  return {
    id: defaults.serverId,
    name: defaults.serverName,
    enabled: true,
    api: {
      url: defaults.apiUrl,
      username: "opencode",
      passwordEnv: defaults.passwordEnv,
    },
    management: {
      mode: "stack",
      sshHost: defaults.sshHost,
      stackScript: defaults.stackScript,
      statusFormat: "json",
    },
    policy: {
      requiresConfirmation: true,
      protectedActions: ["prompt", "stop", "restart", "service"],
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/server/onboarding/derive.test.ts`

Expected: PASS.

---

### Task 2: Server Registry Writer

**Files:**
- Create: `src/server/onboarding/registry-writer.ts`
- Test: `tests/server/onboarding/registry-writer.test.ts`

**Interfaces:**
- Consumes: `createServerConfigFromDefaults(defaults: ServerOnboardingDefaults): ServerConfig`
- Produces: `upsertServerConfig(options: UpsertServerConfigOptions): Promise<void>`

- [ ] **Step 1: Write the failing test**

Add `tests/server/onboarding/registry-writer.test.ts`:

```typescript
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { deriveServerOnboardingDefaults, createServerConfigFromDefaults } from "../../../src/server/onboarding/derive.js";
import { upsertServerConfig } from "../../../src/server/onboarding/registry-writer.js";

async function makeTempServersFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-onboarding-"));
  return path.join(dir, "servers.json");
}

describe("upsertServerConfig", () => {
  test("creates servers.json with the new server when missing", async () => {
    const filePath = await makeTempServersFile();
    const server = createServerConfigFromDefaults(deriveServerOnboardingDefaults({ ip: "203.0.113.10" }));

    await upsertServerConfig({ filePath, server });

    const parsed = JSON.parse(await fs.readFile(filePath, "utf-8"));
    expect(parsed.defaultServerId).toBe("server-203-0-113-10");
    expect(parsed.servers).toEqual([server]);
  });

  test("preserves existing default server and appends a new server", async () => {
    const filePath = await makeTempServersFile();
    await fs.writeFile(
      filePath,
      JSON.stringify({
        defaultServerId: "default",
        servers: [{ id: "default", name: "Default", enabled: true, api: { url: "http://localhost:4096" }, management: { mode: "stack", stackScript: "/x" } }],
      }),
    );
    const server = createServerConfigFromDefaults(deriveServerOnboardingDefaults({ ip: "203.0.113.10" }));

    await upsertServerConfig({ filePath, server });

    const parsed = JSON.parse(await fs.readFile(filePath, "utf-8"));
    expect(parsed.defaultServerId).toBe("default");
    expect(parsed.servers.map((item: { id: string }) => item.id)).toEqual(["default", "server-203-0-113-10"]);
    expect(await fs.readFile(filePath, "utf-8")).toMatch(/\n$/);
  });

  test("rejects duplicate server ids unless allowUpdate is true", async () => {
    const filePath = await makeTempServersFile();
    const server = createServerConfigFromDefaults(deriveServerOnboardingDefaults({ ip: "203.0.113.10" }));
    await upsertServerConfig({ filePath, server });

    await expect(upsertServerConfig({ filePath, server })).rejects.toThrow("already exists");
    await expect(upsertServerConfig({ filePath, server, allowUpdate: true })).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/server/onboarding/registry-writer.test.ts`

Expected: FAIL because `registry-writer.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/server/onboarding/registry-writer.ts`:

```typescript
import { promises as fs } from "node:fs";
import type { ServerConfig, ServersConfigFile } from "../types.js";

export interface UpsertServerConfigOptions {
  readonly filePath: string;
  readonly server: ServerConfig;
  readonly allowUpdate?: boolean;
}

async function readServersConfig(filePath: string): Promise<ServersConfigFile> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf-8")) as ServersConfigFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { servers: [] };
    }
    throw error;
  }
}

export async function upsertServerConfig(options: UpsertServerConfigOptions): Promise<void> {
  const config = await readServersConfig(options.filePath);
  const index = config.servers.findIndex((server) => server.id === options.server.id);

  if (index >= 0 && !options.allowUpdate) {
    throw new Error(`Server ${options.server.id} already exists`);
  }

  const servers = [...config.servers];
  if (index >= 0) {
    servers[index] = options.server;
  } else {
    servers.push(options.server);
  }

  const nextConfig: ServersConfigFile = {
    defaultServerId: config.defaultServerId ?? servers[0]?.id,
    servers,
  };

  await fs.writeFile(options.filePath, `${JSON.stringify(nextConfig, null, 2)}\n`, "utf-8");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/server/onboarding/registry-writer.test.ts`

Expected: PASS.

---

### Task 3: Onboarding Executor And Service

**Files:**
- Create: `src/server/onboarding/executor.ts`
- Create: `src/server/onboarding/service.ts`
- Test: `tests/server/onboarding/service.test.ts`

**Interfaces:**
- Consumes: `deriveServerOnboardingDefaults`, `createServerConfigFromDefaults`, `upsertServerConfig`
- Produces: `addServer(request: AddServerRequest, deps?: AddServerDeps): Promise<AddServerResult>`

- [ ] **Step 1: Write the failing test**

Add `tests/server/onboarding/service.test.ts`:

```typescript
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { addServer } from "../../../src/server/onboarding/service.js";
import type { CommandExecutor } from "../../../src/server/onboarding/executor.js";

async function makeFixture(): Promise<{ serversFilePath: string; sshKeyPath: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-onboarding-service-"));
  const sshKeyPath = path.join(dir, "id_ed25519");
  await fs.writeFile(sshKeyPath, "fake-key", "utf-8");
  return { serversFilePath: path.join(dir, "servers.json"), sshKeyPath };
}

describe("addServer", () => {
  test("returns invalid_input for invalid IP", async () => {
    const { serversFilePath, sshKeyPath } = await makeFixture();
    const result = await addServer({ ip: "bad", sshKeyPath }, { serversFilePath });

    expect(result).toEqual({ success: false, stage: "invalid_input", error: "Invalid server IP: bad" });
    await expect(fs.readFile(serversFilePath, "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("returns ssh_key_missing when key path does not exist", async () => {
    const { serversFilePath } = await makeFixture();
    const result = await addServer({ ip: "203.0.113.10", sshKeyPath: "/missing/key" }, { serversFilePath });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.stage).toBe("ssh_key_missing");
    }
  });

  test("runs SSH probe, restore, safety update, status probe, and writes config", async () => {
    const { serversFilePath, sshKeyPath } = await makeFixture();
    const calls: string[] = [];
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer({ ip: "203.0.113.10", sshKeyPath }, { serversFilePath, executor });

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(4);
    expect(calls[0]).toContain("root@203.0.113.10 true");
    expect(calls[1]).toContain("bootstrap-restore.sh");
    expect(calls[2]).toContain("TELEGRAM_BOT_ENABLED");
    expect(calls[3]).toContain("status --json");
    const parsed = JSON.parse(await fs.readFile(serversFilePath, "utf-8"));
    expect(parsed.servers[0].id).toBe("server-203-0-113-10");
  });

  test("dry-run does not execute commands or write config", async () => {
    const { serversFilePath, sshKeyPath } = await makeFixture();
    const executor: CommandExecutor = { execFile: vi.fn() };

    const result = await addServer({ ip: "203.0.113.10", sshKeyPath, dryRun: true }, { serversFilePath, executor });

    expect(result.success).toBe(true);
    expect(executor.execFile).not.toHaveBeenCalled();
    await expect(fs.readFile(serversFilePath, "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/server/onboarding/service.test.ts`

Expected: FAIL because `service.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/server/onboarding/executor.ts`:

```typescript
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandExecutor {
  execFile(file: string, args: readonly string[]): Promise<CommandResult>;
}

export const defaultCommandExecutor: CommandExecutor = {
  async execFile(file, args) {
    const { stdout, stderr } = await execFileAsync(file, [...args], { timeout: 600_000 });
    return { stdout, stderr };
  },
};
```

Create `src/server/onboarding/service.ts`:

```typescript
import { promises as fs } from "node:fs";
import { getRuntimePaths } from "../../runtime/paths.js";
import { createServerConfigFromDefaults, deriveServerOnboardingDefaults, parseServerIp } from "./derive.js";
import { defaultCommandExecutor, type CommandExecutor } from "./executor.js";
import { upsertServerConfig } from "./registry-writer.js";
import type { AddServerRequest, AddServerResult, ServerOnboardingFailureStage } from "./types.js";

const DEFAULT_RESTORE_REPO_URL = "https://github.com/CryptoAlchemik/opencode-stack-backup.git";
const DEFAULT_RESTORE_DIR = "/var/opt/opencode-stack-backup";
const DEFAULT_CREDENTIALS_ARCHIVE = "/var/opt/opencode-stack-configs.tar.age";

export interface AddServerDeps {
  readonly serversFilePath?: string;
  readonly executor?: CommandExecutor;
}

function failure(stage: ServerOnboardingFailureStage, error: string): AddServerResult {
  return { success: false, stage, error };
}

function sshArgs(sshKeyPath: string, ip: string, command: string): string[] {
  return [
    "-i",
    sshKeyPath,
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "StrictHostKeyChecking=accept-new",
    `root@${ip}`,
    command,
  ];
}

function buildRestoreCommand(): string {
  const repoUrl = process.env.SERVER_ONBOARDING_RESTORE_REPO_URL ?? DEFAULT_RESTORE_REPO_URL;
  const restoreDir = process.env.SERVER_ONBOARDING_RESTORE_DIR ?? DEFAULT_RESTORE_DIR;
  const credentials = process.env.SERVER_ONBOARDING_CREDENTIALS_ARCHIVE ?? DEFAULT_CREDENTIALS_ARCHIVE;
  const identity = process.env.SERVER_ONBOARDING_AGE_IDENTITY;
  const identityArg = identity ? ` --identity=${identity}` : "";
  return [
    "mkdir -p /var/opt",
    `test -d ${restoreDir}/.git || git clone ${repoUrl} ${restoreDir}`,
    `cd ${restoreDir}`,
    `./bootstrap-restore.sh --credentials=${credentials}${identityArg}`,
  ].join(" && ");
}

export async function addServer(request: AddServerRequest, deps: AddServerDeps = {}): Promise<AddServerResult> {
  const ip = parseServerIp(request.ip);
  if (!ip) {
    return failure("invalid_input", `Invalid server IP: ${request.ip}`);
  }

  if (!request.sshKeyPath.startsWith("/")) {
    return failure("ssh_key_missing", "SSH key path must be absolute");
  }

  try {
    await fs.access(request.sshKeyPath);
  } catch {
    return failure("ssh_key_missing", `SSH key does not exist: ${request.sshKeyPath}`);
  }

  const defaults = deriveServerOnboardingDefaults({
    ip,
    serverId: request.serverId,
    serverName: request.serverName,
  });
  const server = createServerConfigFromDefaults(defaults);
  const dryRun = request.dryRun === true;

  if (!dryRun) {
    const executor = deps.executor ?? defaultCommandExecutor;
    try {
      await executor.execFile("ssh", sshArgs(request.sshKeyPath, ip, "true"));
    } catch (error) {
      return failure("ssh_connection_failed", error instanceof Error ? error.message : String(error));
    }
    try {
      await executor.execFile("ssh", sshArgs(request.sshKeyPath, ip, buildRestoreCommand()));
    } catch (error) {
      return failure("restore_failed", error instanceof Error ? error.message : String(error));
    }
    try {
      await executor.execFile("ssh", sshArgs(request.sshKeyPath, ip, "grep -q '^TELEGRAM_BOT_ENABLED=' /var/opt/opencode-telegram-group-topics-bot/opencode-stack.services.conf && sed -i 's/^TELEGRAM_BOT_ENABLED=.*/TELEGRAM_BOT_ENABLED=\"0\"/' /var/opt/opencode-telegram-group-topics-bot/opencode-stack.services.conf || printf '\nTELEGRAM_BOT_ENABLED=\"0\"\n' >> /var/opt/opencode-telegram-group-topics-bot/opencode-stack.services.conf"));
      await executor.execFile("ssh", sshArgs(request.sshKeyPath, ip, `${defaults.stackScript} status --json`));
    } catch (error) {
      return failure("remote_stack_failed", error instanceof Error ? error.message : String(error));
    }
  }

  if (!dryRun) {
    try {
      await upsertServerConfig({
        filePath: deps.serversFilePath ?? getRuntimePaths().serversFilePath,
        server,
        allowUpdate: request.allowUpdate,
      });
    } catch (error) {
      return failure("config_write_failed", error instanceof Error ? error.message : String(error));
    }
  }

  return { success: true, server, passwordEnv: defaults.passwordEnv, dryRun };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/server/onboarding/service.test.ts`

Expected: PASS.

---

### Task 4: CLI Server Add Command

**Files:**
- Modify: `src/cli/args.ts`
- Modify: `src/cli.ts`
- Test: `tests/cli/args.test.ts`
- Test: `tests/cli/server-add.test.ts`

**Interfaces:**
- Consumes: `addServer(request: AddServerRequest, deps?: AddServerDeps): Promise<AddServerResult>`
- Produces: CLI command `opencode-telegram-group-topics-bot server add <ip> --key <path> [--name <name>] [--id <id>] [--dry-run]`

- [ ] **Step 1: Write failing parser tests**

Update `tests/cli/args.test.ts` with cases for:

```typescript
expect(parseCliArgs(["server", "add", "203.0.113.10", "--key", "/root/.ssh/k"])).toMatchObject({
  command: "server",
  serverAction: "add",
  serverIp: "203.0.113.10",
  serverKeyPath: "/root/.ssh/k",
  daemon: false,
  showHelp: false,
});

expect(parseCliArgs(["server", "add", "203.0.113.10"])).toMatchObject({
  command: "server",
  showHelp: true,
  error: "Option --key is required for server add",
});
```

- [ ] **Step 2: Run parser tests to verify failure**

Run: `npm test -- tests/cli/args.test.ts`

Expected: FAIL because `server` is not a supported CLI command.

- [ ] **Step 3: Implement parser support**

Modify `src/cli/args.ts`:

```typescript
export type CliCommand = "start" | "status" | "stop" | "config" | "server";

export interface ParsedCliArgs {
  command: CliCommand;
  mode?: RuntimeMode;
  daemon: boolean;
  showHelp: boolean;
  error?: string;
  serverAction?: "add";
  serverIp?: string;
  serverKeyPath?: string;
  serverName?: string;
  serverId?: string;
  dryRun?: boolean;
}
```

Add `server` to `SUPPORTED_COMMANDS`, then parse `server add` before the existing generic option loop. Accept `--key`, `--name`, `--id`, and `--dry-run`. Return exact error text `Option --key is required for server add` when missing.

- [ ] **Step 4: Run parser tests to verify pass**

Run: `npm test -- tests/cli/args.test.ts`

Expected: PASS.

- [ ] **Step 5: Write CLI dispatch test**

Add `tests/cli/server-add.test.ts` using existing CLI test conventions. If no direct `runCli` export exists, first export `runCli` from `src/cli.ts`. Mock `src/server/onboarding/service.js` and assert `addServer` receives `{ ip, sshKeyPath, serverName, serverId, dryRun }`.

- [ ] **Step 6: Implement CLI dispatch**

Modify `src/cli.ts` so `runCli` handles `parsedArgs.command === "server"` by importing `addServer`, calling it, printing success summary to stdout, and returning `EXIT_INVALID_ARGS` for failure.

- [ ] **Step 7: Run CLI tests**

Run: `npm test -- tests/cli/args.test.ts tests/cli/server-add.test.ts`

Expected: PASS.

---

### Task 5: Telegram `/server` Command Flow

**Files:**
- Create: `src/bot/commands/server.ts`
- Modify: `src/bot/commands/definitions.ts`
- Modify: `src/bot/commands/constants.ts`
- Modify: `src/bot/index.ts`
- Modify: `src/i18n/en.ts`
- Test: `tests/bot/commands/server.test.ts`

**Interfaces:**
- Consumes: `addServer(request: AddServerRequest): Promise<AddServerResult>`
- Produces: `serverCommand(ctx: CommandContext<Context>): Promise<void>`
- Produces: `handleServerOnboardingText(ctx: Context): Promise<boolean>`

- [ ] **Step 1: Write failing Telegram command tests**

Add `tests/bot/commands/server.test.ts` with tests that:

```typescript
test("/server without IP replies with usage", async () => {
  // Given: a command context with text "/server"
  // When: serverCommand(ctx) runs
  // Then: ctx.reply is called with usage text and no interaction starts
});

test("/server with IP asks for SSH key path", async () => {
  // Given: a command context with text "/server 203.0.113.10"
  // When: serverCommand(ctx) runs
  // Then: ctx.reply asks for the key path and interaction metadata includes ip
});

test("key path reply runs onboarding and clears interaction", async () => {
  // Given: interaction metadata has flow server_onboarding and ip 203.0.113.10
  // When: handleServerOnboardingText receives /root/.ssh/k
  // Then: addServer is called and interaction is cleared
});
```

Use concrete mocks following existing command test patterns in `tests/bot/commands/*.test.ts`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- tests/bot/commands/server.test.ts`

Expected: FAIL because `server.ts` does not exist.

- [ ] **Step 3: Implement Telegram command module**

Create `src/bot/commands/server.ts`:

```typescript
import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { interactionManager } from "../../interaction/manager.js";
import { INTERACTION_CLEAR_REASON } from "../../interaction/constants.js";
import { addServer } from "../../server/onboarding/service.js";
import { parseServerIp } from "../../server/onboarding/derive.js";
import { getScopeKeyFromContext } from "../scope.js";

const FLOW = "server_onboarding";

function getCommandArgument(ctx: CommandContext<Context>): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}

export async function serverCommand(ctx: CommandContext<Context>): Promise<void> {
  const ip = parseServerIp(getCommandArgument(ctx));
  if (!ip) {
    await ctx.reply(t("server_onboarding.usage"));
    return;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "text",
      metadata: { flow: FLOW, ip },
      allowedCommands: ["/help", "/status", "/abort"],
    },
    scopeKey,
  );
  await ctx.reply(t("server_onboarding.ask_key", { ip }));
}

export async function handleServerOnboardingText(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.metadata.flow !== FLOW || typeof state.metadata.ip !== "string") {
    return false;
  }

  const sshKeyPath = ctx.message?.text?.trim();
  if (!sshKeyPath) {
    await ctx.reply(t("server_onboarding.key_required"));
    return true;
  }

  await ctx.reply(t("server_onboarding.running", { ip: state.metadata.ip }));
  const result = await addServer({ ip: state.metadata.ip, sshKeyPath });
  interactionManager.clear(INTERACTION_CLEAR_REASON.COMPLETED, scopeKey);

  if (!result.success) {
    await ctx.reply(t("server_onboarding.error", { stage: result.stage, error: result.error }));
    return true;
  }

  await ctx.reply(t("server_onboarding.success", {
    name: result.server.name,
    id: result.server.id,
    passwordEnv: result.passwordEnv,
  }));
  return true;
}
```

- [ ] **Step 4: Register command and i18n**

Modify `src/bot/commands/definitions.ts` to add `{ command: BOT_COMMAND.SERVER, descriptionKey: "cmd.description.server" }` near `SERVERS`.

Modify `src/i18n/en.ts` to add:

```typescript
"cmd.description.server": "Add a new OpenCode server",
"server_onboarding.usage": "Usage: /server <ip>",
"server_onboarding.ask_key": "Send the SSH private key path for {ip}.",
"server_onboarding.key_required": "Send an absolute SSH private key path.",
"server_onboarding.running": "Adding server {ip}...",
"server_onboarding.success": "Server added: {name} ({id}). Add password env var: {passwordEnv}",
"server_onboarding.error": "Failed at {stage}: {error}",
```

Modify `src/bot/index.ts` to register `bot.command(BOT_COMMAND.SERVER, serverCommand)` and call `handleServerOnboardingText(ctx)` in the text-message path before generic prompt handling.

- [ ] **Step 5: Run Telegram tests**

Run: `npm test -- tests/bot/commands/server.test.ts`

Expected: PASS.

---

### Task 6: Documentation And Verification

**Files:**
- Modify: `docs/MULTI_SERVER_RU.md`
- Modify: `docs/MULTI_SERVER.md`
- Possibly modify: `README.md`

**Interfaces:**
- Consumes: CLI command and Telegram command from Tasks 4-5.
- Produces: documented automated onboarding path.

- [ ] **Step 1: Update docs**

Add a short automated onboarding section:

```markdown
## Automated Server Onboarding

CLI:

```bash
opencode-telegram-group-topics-bot server add <ip> --key <absolute-key-path>
```

Telegram:

```text
/server <ip>
```

The bot then asks for the SSH private key path. The key content is never stored in `servers.json`; only the generated server registry entry is written. Remote restore is delegated to `/var/opt/opencode-stack-backup/bootstrap-restore.sh`.
```

- [ ] **Step 2: Run focused tests**

Run:

```bash
npm test -- tests/server/onboarding/derive.test.ts tests/server/onboarding/registry-writer.test.ts tests/server/onboarding/service.test.ts tests/cli/args.test.ts tests/cli/server-add.test.ts tests/bot/commands/server.test.ts
```

Expected: PASS.

- [ ] **Step 3: Run full verification**

Run:

```bash
npm run build
npm run lint
npm test
```

Expected: all commands exit 0.

- [ ] **Step 4: Review code quality**

For every new or edited TypeScript file, check pure LOC and single responsibility. If any file exceeds 250 pure LOC, split it before claiming completion.

---

## Self-Review

- Spec coverage: CLI, Telegram flow, shared service, external restore-kit contract, `servers.json` mutation, remote Telegram safety, error stages, and tests are each mapped to tasks.
- Placeholder scan: no `TBD`, `TODO`, or unspecified implementation steps remain.
- Type consistency: `AddServerRequest`, `AddServerResult`, `CommandExecutor`, `upsertServerConfig`, and Telegram handler names are consistent across tasks.
- Intentional deferral: real SSH config file alias management is not in first implementation; commands use explicit `ssh -i` options as specified.
