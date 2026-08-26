import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SshAliasDetails {
  readonly found: boolean;
  readonly alias?: string;
  readonly hostName?: string;
  readonly user?: string;
  readonly identityFile?: string;
}

export function getDefaultSshConfigPath(): string {
  return process.env.SERVER_ONBOARDING_SSH_CONFIG ?? path.join(os.homedir(), ".ssh", "config");
}

export function buildManagedSshBlock(alias: string, ip: string, sshKeyPath: string): string {
  return [
    `# opencode-telegram-group-topics-bot ${alias} BEGIN`,
    `Host ${alias}`,
    `  HostName ${ip}`,
    "  User root",
    `  IdentityFile ${sshKeyPath}`,
    "  IdentitiesOnly yes",
    "  StrictHostKeyChecking accept-new",
    `# opencode-telegram-group-topics-bot ${alias} END`,
  ].join("\n");
}

export async function writeManagedSshAlias(
  filePath: string,
  alias: string,
  ip: string,
  sshKeyPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const block = buildManagedSshBlock(alias, ip, sshKeyPath);
  let current = "";
  try {
    current = await fs.readFile(filePath, "utf-8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  const start = `# opencode-telegram-group-topics-bot ${alias} BEGIN`;
  const end = `# opencode-telegram-group-topics-bot ${alias} END`;
  const pattern = new RegExp(
    `${start.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?${end.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
  );
  const next = pattern.test(current)
    ? current.replace(pattern, block)
    : `${current.trimEnd()}${current.trim().length > 0 ? "\n\n" : ""}${block}\n`;
  await fs.writeFile(filePath, next, "utf-8");
}

export async function findSshAlias(alias: string, filePath?: string): Promise<SshAliasDetails> {
  const targetPath = filePath ?? getDefaultSshConfigPath();
  let content = "";
  try {
    content = await fs.readFile(targetPath, "utf-8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { found: false };
    }
    throw error;
  }

  const lines = content.split(/\r?\n/);
  let currentHost: string | null = null;
  let hostName: string | undefined;
  let user: string | undefined;
  let identityFile: string | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const [directive, ...rest] = line.split(/\s+/);
    if (!directive) {
      continue;
    }

    if (directive.toLowerCase() === "host") {
      if (currentHost === alias) {
        return {
          found: true,
          alias: currentHost,
          hostName,
          user,
          identityFile,
        };
      }
      currentHost = rest.find((pattern) => pattern === alias) ?? null;
      hostName = undefined;
      user = undefined;
      identityFile = undefined;
      continue;
    }

    if (currentHost) {
      const lower = directive.toLowerCase();
      let value = rest.join(" ").trim();
      if (value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
      }

      if (lower === "hostname") {
        hostName = value;
      } else if (lower === "user") {
        user = value;
      } else if (lower === "identityfile") {
        if (value.startsWith("~/")) {
          value = path.join(os.homedir(), value.slice(2));
        }
        identityFile = value;
      }
    }
  }

  if (currentHost === alias) {
    return {
      found: true,
      alias: currentHost,
      hostName,
      user,
      identityFile,
    };
  }

  return { found: false };
}
