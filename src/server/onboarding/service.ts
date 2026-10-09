import { promises as fs } from "node:fs";
import { getRuntimePaths } from "../../runtime/paths.js";
import {
  createServerConfigFromDefaults,
  deriveServerOnboardingDefaults,
  parseServerIp,
} from "./derive.js";
import { defaultCommandExecutor, type CommandExecutor } from "./executor.js";
import {
  DefaultOnboardingKitProvider,
  formatWizardEvent,
  type OnboardingKitProvider,
} from "./kit-provider.js";
import { isValidSshAlias } from "../shell.js";
import { upsertServerConfig } from "./registry-writer.js";
import {
  findSshAlias,
  getDefaultSshConfigPath,
  writeManagedSshAlias,
} from "./ssh-config.js";
import type {
  AddServerRequest,
  AddServerResult,
  ServerOnboardingFailureStage,
  ServerOnboardingProgressEvent,
} from "./types.js";

const DEFAULT_RESTORE_DIR = "/var/opt/opencode-stack-backup";
const DEFAULT_CREDENTIALS_ARCHIVE = "/var/opt/opencode-stack-configs.tar.age";
const REMOTE_STACK_CONFIG = "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.services.conf";

export interface AddServerDeps {
  readonly serversFilePath?: string;
  readonly executor?: CommandExecutor;
  readonly kitProvider?: OnboardingKitProvider;
  readonly sshConfigPath?: string;
  readonly onProgress?: (event: ServerOnboardingProgressEvent) => void | Promise<void>;
}

function failure(stage: ServerOnboardingFailureStage, error: string): AddServerResult {
  return { success: false, stage, error };
}

function sshTargetArgs(alias: string, command: string, sshKeyPath?: string, ip?: string): string[] {
  if (sshKeyPath && ip) {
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
  return [alias, command];
}

function buildDisableRemoteBotCommand(): string {
  return `grep -q '^TELEGRAM_BOT_ENABLED=' ${REMOTE_STACK_CONFIG} && sed -i 's/^TELEGRAM_BOT_ENABLED=.*/TELEGRAM_BOT_ENABLED="0"/' ${REMOTE_STACK_CONFIG} || printf '\\nTELEGRAM_BOT_ENABLED="0"\\n' >> ${REMOTE_STACK_CONFIG}`;
}

function buildRemoteBotTokenCommand(tokenEnv: string): string {
  return `grep -q '^TELEGRAM_BOT_ENABLED=' ${REMOTE_STACK_CONFIG} && sed -i 's/^TELEGRAM_BOT_ENABLED=.*/TELEGRAM_BOT_ENABLED="1"/' ${REMOTE_STACK_CONFIG} || printf '\\nTELEGRAM_BOT_ENABLED="1"\\n' >> ${REMOTE_STACK_CONFIG}; grep -q '^TELEGRAM_BOT_TOKEN=' ${REMOTE_STACK_CONFIG} && sed -i 's/^TELEGRAM_BOT_TOKEN=.*/TELEGRAM_BOT_TOKEN="$${tokenEnv}"/' ${REMOTE_STACK_CONFIG} || printf 'TELEGRAM_BOT_TOKEN="$${tokenEnv}"\\n' >> ${REMOTE_STACK_CONFIG}`;
}

async function canAccessFile(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function emitProgress(
  onProgress: AddServerDeps["onProgress"],
  event: ServerOnboardingProgressEvent,
): Promise<void> {
  await onProgress?.(event);
}

async function syncRestoreKit(executor: CommandExecutor, alias: string, ip?: string, sshKeyPath?: string, localSelectionPath?: string, remoteSelectionPath?: string, identity?: string): Promise<void> {
  const restoreDir = process.env.SERVER_ONBOARDING_RESTORE_DIR ?? DEFAULT_RESTORE_DIR;
  const credentials = process.env.SERVER_ONBOARDING_CREDENTIALS_ARCHIVE ?? DEFAULT_CREDENTIALS_ARCHIVE;

  await executor.execFile("ssh", sshTargetArgs(alias, `mkdir -p ${restoreDir} $(dirname ${credentials})`, sshKeyPath, ip));

  let sshOpt = "-o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new";
  if (sshKeyPath) sshOpt += ` -i ${sshKeyPath}`;
  const target = sshKeyPath && ip ? `root@${ip}` : alias;

  await executor.execFile("rsync", [
    "-avz",
    "--exclude=.git",
    "-e", `ssh ${sshOpt}`,
    `${restoreDir}/`,
    `${target}:${restoreDir}/`
  ]);

  const scpBaseArgs = [
    "-o", "IdentitiesOnly=yes",
    "-o", "StrictHostKeyChecking=accept-new",
  ];
  if (sshKeyPath) {
    scpBaseArgs.push("-i", sshKeyPath);
  }

  if (localSelectionPath && remoteSelectionPath) {
    await executor.execFile("scp", [...scpBaseArgs, localSelectionPath, `${target}:${remoteSelectionPath}`]);
  }

  await executor.execFile("scp", [...scpBaseArgs, credentials, `${target}:${credentials}`]);

  if (identity) {
    await executor.execFile("scp", [...scpBaseArgs, identity, `${target}:${identity}`]);
  }
}

export async function addServer(
  request: AddServerRequest,
  deps: AddServerDeps = {},
): Promise<AddServerResult> {
  let ip = request.ip ? parseServerIp(request.ip) : null;
  let sshKeyPath = request.sshKeyPath;
  const alias = request.alias?.trim();
  const sshConfigPath = deps.sshConfigPath ?? getDefaultSshConfigPath();

  if (alias && !isValidSshAlias(alias)) {
    return failure("invalid_input", `Invalid SSH alias: ${alias}`);
  }

  if (alias) {
    const aliasDetails = await findSshAlias(alias, sshConfigPath);
    if (aliasDetails.found) {
      if (!ip && aliasDetails.hostName) {
        ip = parseServerIp(aliasDetails.hostName);
      }
      if (!sshKeyPath && aliasDetails.identityFile) {
        sshKeyPath = aliasDetails.identityFile;
      }
    } else if (!ip || !sshKeyPath) {
      return failure("invalid_input", `SSH alias "${alias}" not found in SSH config`);
    }
  }

  if (!ip) {
    return failure("invalid_input", `Invalid server IP: ${request.ip ?? "none"}`);
  }

  if (sshKeyPath) {
    if (!sshKeyPath.startsWith("/")) {
      return failure("ssh_key_missing", "SSH key path must be absolute");
    }
    if (!(await canAccessFile(sshKeyPath))) {
      return failure("ssh_key_missing", `SSH key does not exist: ${sshKeyPath}`);
    }
  }

  const defaults = deriveServerOnboardingDefaults({
    ip,
    alias,
    serverId: request.serverId,
    serverName: request.serverName,
  });
  const server = createServerConfigFromDefaults(defaults);
  const dryRun = request.dryRun === true;
  const remoteBotMode = request.remoteBotMode ?? "disable";

  let identity = process.env.SERVER_ONBOARDING_AGE_IDENTITY;
  if (!identity && (await canAccessFile("/root/opencode-stack-age-key.txt"))) {
    identity = "/root/opencode-stack-age-key.txt";
  }

  const executor = deps.executor ?? defaultCommandExecutor;
  const kitProvider = deps.kitProvider ?? new DefaultOnboardingKitProvider();
  try {
    if (sshKeyPath) {
      await writeManagedSshAlias(sshConfigPath, defaults.sshAlias, ip, sshKeyPath);
    }
    await emitProgress(deps.onProgress, {
      stage: "ssh_alias",
      message: `SSH alias ${defaults.sshAlias} configured`,
    });
    await emitProgress(deps.onProgress, {
      stage: "ssh_probe",
      message: `Checking SSH access to ${ip ?? defaults.sshAlias}`,
    });
    await executor.execFile("ssh", sshTargetArgs(defaults.sshAlias, "true", sshKeyPath, ip));
  } catch (error) {
    return failure("ssh_connection_failed", error instanceof Error ? error.message : String(error));
  }

  const restoreDir = process.env.SERVER_ONBOARDING_RESTORE_DIR ?? DEFAULT_RESTORE_DIR;
  const followUpScript = `${restoreDir}/scripts/configure-remote-opencode-access.sh`;
  if (!dryRun && !(await canAccessFile(followUpScript))) {
    return failure("restore_failed", `Restore kit follow-up script is missing: ${followUpScript}`);
  }

    try {
      await emitProgress(deps.onProgress, {
        stage: "restore",
        message: "Synchronizing remote restore kit and config archive",
      });
      const remoteSelectionPath = request.restoreSelectionPath ? "/var/opt/opencode-stack-backup/restore-selection.json" : undefined;
      await syncRestoreKit(executor, defaults.sshAlias, ip, sshKeyPath, request.restoreSelectionPath, remoteSelectionPath, identity);
    } catch (error) {
      return failure("restore_failed", error instanceof Error ? `Sync failed: ${error.message}` : String(error));
    }

  try {
    await emitProgress(deps.onProgress, {
      stage: "restore",
      message: "Running remote restore kit",
    });
    const remoteSelectionPath = request.restoreSelectionPath ? "/var/opt/opencode-stack-backup/restore-selection.json" : undefined;
    const wizardResult = await kitProvider.runWizard(
      executor,
      {
        sshAlias: defaults.sshAlias,
        selectionPath: remoteSelectionPath ?? "/var/opt/opencode-stack-backup/restore-selection.json",
        credentialsPath: process.env.SERVER_ONBOARDING_CREDENTIALS_ARCHIVE ?? DEFAULT_CREDENTIALS_ARCHIVE,
        identityPath: identity,
        dryRun,
        serverAlias: defaults.sshAlias,
        useGit: request.useGit,
      },
      async (event) => {
        await emitProgress(deps.onProgress, {
          stage: "restore",
          message: formatWizardEvent(event),
        });
      },
    );
    if (!wizardResult.ok) {
      return failure("restore_failed", wizardResult.error ?? "Restore wizard failed");
    }
  } catch (error) {
    return failure("restore_failed", error instanceof Error ? error.message : String(error));
  }

  if (!dryRun) {
    try {
      if (remoteBotMode === "disable") {
        await emitProgress(deps.onProgress, {
          stage: "remote_bot:disable",
          message: "Disabling Telegram bot polling on remote host",
        });
        await executor.execFile("ssh", sshTargetArgs(defaults.sshAlias, buildDisableRemoteBotCommand(), sshKeyPath, ip));
      } else if (remoteBotMode === "new-token") {
        if (!request.remoteBotTokenEnv) {
          return failure("invalid_input", "remoteBotTokenEnv is required for new-token mode");
        }
        await emitProgress(deps.onProgress, {
          stage: "remote_bot:new-token",
          message: "Configuring remote Telegram bot token environment variable",
        });
        await executor.execFile("ssh", sshTargetArgs(defaults.sshAlias, buildRemoteBotTokenCommand(request.remoteBotTokenEnv), sshKeyPath, ip));
      } else {
        await emitProgress(deps.onProgress, {
          stage: "remote_bot:keep",
          message: "Keeping remote Telegram bot polling configuration unchanged",
        });
      }

      await emitProgress(deps.onProgress, {
        stage: "remote_stack",
        message: "Checking remote stack status",
      });
      await executor.execFile("ssh", sshTargetArgs(defaults.sshAlias, `${defaults.stackScript} status --json`, sshKeyPath, ip));
      await executor.execFile("bash", [
        followUpScript,
        "--id",
        defaults.serverId,
        "--name",
        defaults.serverName,
        "--alias",
        defaults.sshAlias,
        "--ip",
        ip,
        "--local-port",
        String(defaults.localPort),
        "--skip-registry",
      ]);
    } catch (error) {
      return failure("remote_stack_failed", error instanceof Error ? error.message : String(error));
    }

    try {
      await emitProgress(deps.onProgress, {
        stage: "config",
        message: "Writing server registry entry",
      });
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
