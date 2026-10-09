import { assertValidSshAlias } from "../shell.js";
import type { ServerConfig } from "../types.js";
import type {
  ServerIp,
  ServerOnboardingDefaults,
  ServerOnboardingDefaultsInput,
} from "./types.js";

const DEFAULT_STACK_SCRIPT = "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh";
const PROTECTED_REMOTE_ACTIONS = ["prompt", "stop", "restart", "service"] as const;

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
  const ip = parseServerIp(input.ip);
  if (!ip) {
    throw new Error(`Invalid server IP: ${input.ip}`);
  }

  const sshAlias = input.alias?.trim() || `opencode-${ip.replace(/\./g, "-")}`;
  assertValidSshAlias(sshAlias);
  const defaultServerId = input.alias?.trim() ? `server-${sanitizeIdentifier(input.alias.trim())}` : `server-${ip.replace(/\./g, "-")}`;
  const serverId = sanitizeIdentifier(input.serverId?.trim() || defaultServerId);
  const lastOctet = Number.parseInt(ip.split(".").at(-1) ?? "0", 10);
  const localPort = input.localPort ?? 14_400 + lastOctet;
  return {
    ip,
    serverId,
    serverName: input.serverName?.trim() || (input.alias?.trim() ? `OpenCode ${input.alias.trim()}` : `OpenCode ${ip}`),
    sshAlias,
    apiUrl: `http://127.0.0.1:${localPort}`,
    fallbackUrl: `https://${ip}:4443`,
    localPort,
    passwordEnv: `OPENCODE_SERVER_${toEnvIdentifier(serverId)}_PASSWORD`,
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
      fallbackUrl: defaults.fallbackUrl,
      tlsCaFile: `/etc/opencode/tls/${defaults.serverId}-ca.crt`,
      username: "opencode",
      passwordEnv: defaults.passwordEnv,
    },
    management: {
      mode: "stack",
      sshAlias: defaults.sshAlias,
      stackScript: defaults.stackScript,
      statusFormat: "json",
    },
    policy: {
      requiresConfirmation: true,
      protectedActions: [...PROTECTED_REMOTE_ACTIONS],
    },
  };
}
