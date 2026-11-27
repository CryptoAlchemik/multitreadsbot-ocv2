import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { CommandExecutor } from "../../../src/server/onboarding/executor.js";
import type { OnboardingKitProvider } from "../../../src/server/onboarding/kit-provider.js";
import { addServer } from "../../../src/server/onboarding/service.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

let ageIdentityAvailable = true;

beforeEach(() => {
  ageIdentityAvailable = true;
  vi.stubEnv("SERVER_ONBOARDING_AGE_IDENTITY", "");
  const realAccess = fs.access.bind(fs);
  const access = vi.spyOn(fs, "access");
  access.mockImplementation(async (filePath, ...args) => {
    if (filePath === "/root/opencode-stack-age-key.txt") {
      if (ageIdentityAvailable) {
        return Promise.resolve();
      }
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    }
    return realAccess(filePath, ...args);
  });
});

async function makeRestoreKit(dir: string, withFollowUpScript: boolean): Promise<string> {
  const restoreDir = path.join(dir, "restore-kit");
  const followUpScript = path.join(restoreDir, "scripts", "configure-remote-opencode-access.sh");
  await fs.mkdir(path.join(restoreDir, "scripts"), { recursive: true });
  if (withFollowUpScript) {
    await fs.writeFile(followUpScript, "", "utf-8");
  } else {
    await fs.rm(followUpScript, { force: true });
  }
  vi.stubEnv("SERVER_ONBOARDING_RESTORE_DIR", restoreDir);
  return restoreDir;
}

async function makeFixture(): Promise<{
  readonly dir: string;
  readonly serversFilePath: string;
  readonly sshKeyPath: string;
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-onboarding-service-"));
  const sshKeyPath = path.join(dir, "id_ed25519");
  await fs.writeFile(sshKeyPath, "fake-key", "utf-8");
  await makeRestoreKit(dir, true);
  return { dir, serversFilePath: path.join(dir, "servers.json"), sshKeyPath };
}

describe("addServer", () => {
  test("returns invalid_input for invalid IP", async () => {
    const { serversFilePath, sshKeyPath } = await makeFixture();

    const result = await addServer({ ip: "bad", sshKeyPath }, { serversFilePath });

    expect(result).toEqual({ success: false, stage: "invalid_input", error: "Invalid server IP: bad" });
    await expect(fs.readFile(serversFilePath, "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("returns invalid_input for an SSH alias with shell metacharacters", async () => {
    const { serversFilePath } = await makeFixture();

    const result = await addServer({ alias: "a;id", ip: "203.0.113.10" }, { serversFilePath });

    expect(result).toEqual({ success: false, stage: "invalid_input", error: "Invalid SSH alias: a;id" });
  });

  test("fails before restore when the follow-up script is missing", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const restoreDir = await makeRestoreKit(dir, false);
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "disable" },
      { serversFilePath, executor, sshConfigPath: path.join(dir, "ssh_config"), kitProvider },
    );

    expect(result).toEqual({
      success: false,
      stage: "restore_failed",
      error: `Restore kit follow-up script is missing: ${restoreDir}/scripts/configure-remote-opencode-access.sh`,
    });
    expect(kitProvider.runWizard).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("true");
  });

  test("returns ssh_key_missing when key path does not exist", async () => {
    const { serversFilePath } = await makeFixture();

    const result = await addServer({ ip: "203.0.113.10", sshKeyPath: "/missing/key" }, { serversFilePath });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.stage).toBe("ssh_key_missing");
    }
  });

  test("creates a managed SSH alias before writing server config", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const sshConfigPath = path.join(dir, "managed_ssh_config");
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "disable" },
      { serversFilePath, executor, sshConfigPath, kitProvider },
    );

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(8);
    expect(calls[0]).toContain("root@203.0.113.10 true");
    expect(calls[1]).toContain("mkdir");
    expect(calls[2]).toContain("rsync");
    expect(calls[3]).toContain("scp");
    expect(calls[4]).toContain("/root/opencode-stack-age-key.txt");
    expect(calls[4]).toContain("root@203.0.113.10:/root/opencode-stack-age-key.txt");
    expect(calls.join("\n")).not.toContain("bootstrap-restore.sh");
    expect(calls[5]).toContain("TELEGRAM_BOT_ENABLED");
    expect(calls[6]).toContain("status --json");
    expect(calls[7]).toContain("configure-remote-opencode-access.sh");
    expect(calls[7]).toContain("--id server-203-0-113-10");
    expect(calls[7]).toContain("--local-port 14410");
    expect(calls[7]).toContain("--skip-registry");
    expect(kitProvider.runWizard).toHaveBeenCalledWith(
      executor,
      expect.objectContaining({
        sshAlias: "opencode-203-0-113-10",
        selectionPath: "/var/opt/opencode-stack-backup/restore-selection.json",
        credentialsPath: "/var/opt/opencode-stack-configs.tar.age",
        identityPath: "/root/opencode-stack-age-key.txt",
        dryRun: false,
        serverAlias: "opencode-203-0-113-10",
      }),
      expect.any(Function),
    );
    const sshConfig = await fs.readFile(sshConfigPath, "utf-8");
    expect(sshConfig).toContain("Host opencode-203-0-113-10");
    expect(sshConfig).toContain("HostName 203.0.113.10");
    expect(sshConfig).toContain(`IdentityFile ${sshKeyPath}`);
    const parsed = JSON.parse(await fs.readFile(serversFilePath, "utf-8")) as {
      readonly servers: readonly { readonly id: string; readonly management: { readonly sshAlias?: string } }[];
    };
    expect(parsed.servers[0]?.id).toBe("server-203-0-113-10");
    expect(parsed.servers[0]?.management.sshAlias).toBe("opencode-203-0-113-10");
  });

  test("reports progress events for Telegram process streaming", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const progress: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async (_executor, _options, onEvent) => {
        await onEvent({
          ts: "2026-08-26T00:00:00.000Z",
          status: "ok",
          action: "inventory",
          detail: "components: 2",
        });
        return { ok: true, events: [] };
      }),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async () => ({ stdout: "restore line\n", stderr: "" })),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "disable" },
      {
        serversFilePath,
        executor,
        sshConfigPath: path.join(dir, "ssh_config"),
        kitProvider,
        onProgress: (event) => progress.push(`${event.stage}:${event.message}`),
      },
    );

    expect(result.success).toBe(true);
    expect(progress).toEqual([
      "ssh_alias:SSH alias opencode-203-0-113-10 configured",
      "ssh_probe:Checking SSH access to 203.0.113.10",
      "restore:Synchronizing remote restore kit and config archive",
      "restore:Running remote restore kit",
      "restore:[inventory] components: 2",
      "remote_bot:disable:Disabling Telegram bot polling on remote host",
      "remote_stack:Checking remote stack status",
      "config:Writing server registry entry",
    ]);
  });

  test("forwards remote restore output as progress", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const progress: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async (_executor, _options, onEvent) => {
        await onEvent({
          ts: "2026-08-26T00:00:00.000Z",
          status: "ok",
          action: "bootstrap-output",
          detail: "restore started",
        });
        await onEvent({
          ts: "2026-08-26T00:00:01.000Z",
          status: "ok",
          action: "bootstrap-output",
          detail: "restore warning",
        });
        return { ok: true, events: [] };
      }),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async () => ({ stdout: "{}", stderr: "" })),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "disable" },
      {
        serversFilePath,
        executor,
        sshConfigPath: path.join(dir, "ssh_config"),
        kitProvider,
        onProgress: (event) => progress.push(`${event.stage}:${event.message}`),
      },
    );

    expect(result.success).toBe(true);
    expect(progress).toContain("restore:restore started");
    expect(progress).toContain("restore:restore warning");
  });

  test("keeps remote bot polling unchanged when requested", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "keep" },
      { serversFilePath, executor, sshConfigPath: path.join(dir, "ssh_config"), kitProvider },
    );

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(7);
    expect(calls[4]).toContain("/root/opencode-stack-age-key.txt");
    expect(calls[4]).toContain("root@203.0.113.10:/root/opencode-stack-age-key.txt");
    expect(calls.join("\n")).not.toContain("TELEGRAM_BOT_ENABLED");
  });

  test("does not copy age identity when it is unavailable", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    ageIdentityAvailable = false;
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, remoteBotMode: "keep" },
      { serversFilePath, executor, sshConfigPath: path.join(dir, "ssh_config"), kitProvider },
    );

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(6);
    expect(calls.filter((call) => call.includes("scp"))).toHaveLength(1);
    expect(calls.join("\n")).not.toContain("/root/opencode-stack-age-key.txt");
    expect(calls[4]).toContain("status --json");
    expect(calls[5]).toContain("configure-remote-opencode-access.sh");
  });

  test("writes remote bot token env when new-token mode is requested", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      {
        ip: "203.0.113.10",
        sshKeyPath,
        remoteBotMode: "new-token",
        remoteBotTokenEnv: "NEW_REMOTE_BOT_TOKEN",
      },
      { serversFilePath, executor, sshConfigPath: path.join(dir, "ssh_config"), kitProvider },
    );

    expect(result.success).toBe(true);
    expect(calls.join("\n")).toContain("TELEGRAM_BOT_ENABLED");
    expect(calls.join("\n")).toContain("NEW_REMOTE_BOT_TOKEN");
  });

  test("dry-run executes sync and restore with --dry-run but does not write config or mutate stack", async () => {
    const { serversFilePath, sshKeyPath } = await makeFixture();
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { ip: "203.0.113.10", sshKeyPath, dryRun: true },
      { serversFilePath, executor, kitProvider },
    );

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(5);
    expect(calls.join("\n")).not.toContain("bootstrap-restore.sh");
    expect(kitProvider.runWizard).toHaveBeenCalledWith(
      executor,
      expect.objectContaining({ dryRun: true }),
      expect.any(Function),
    );
    expect(calls.join("\n")).not.toContain("TELEGRAM_BOT_ENABLED");
    await expect(fs.readFile(serversFilePath, "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("onboards server using existing SSH alias without explicit IP or key", async () => {
    const { dir, serversFilePath, sshKeyPath } = await makeFixture();
    const sshConfigPath = path.join(dir, "ssh_config");
    await fs.writeFile(
      sshConfigPath,
      `Host prod-cluster-node-1\n  HostName 198.51.100.33\n  User root\n  IdentityFile ${sshKeyPath}\n`,
      "utf-8",
    );
    const calls: string[] = [];
    const kitProvider: OnboardingKitProvider = {
      runWizard: vi.fn(async () => ({ ok: true, events: [] })),
    };
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args) => {
        calls.push([file, ...args].join(" "));
        return { stdout: "{}", stderr: "" };
      }),
    };

    const result = await addServer(
      { alias: "prod-cluster-node-1" },
      { serversFilePath, executor, sshConfigPath, kitProvider },
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.server.management.sshAlias).toBe("prod-cluster-node-1");
      expect(result.server.id).toBe("server-prod-cluster-node-1");
    }
  });
});
