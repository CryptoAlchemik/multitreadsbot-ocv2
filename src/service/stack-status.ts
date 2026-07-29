import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { logger } from "../utils/logger.js";
import { loadStackServicesConfig, type StackServiceSpec } from "./stack-config.js";

const execFileAsync = promisify(execFile);

export interface ServiceStatus {
  readonly id: string;
  readonly name: string;
  readonly enabled: true;
  readonly running: boolean;
  readonly healthy: boolean | null;
  readonly version: string | null;
}

export interface CheckStackServicesOptions {
  readonly configFilePath?: string;
}

async function isPidAlive(stateDir: string, marker: string): Promise<boolean> {
  try {
    const pid = Number.parseInt(await fs.readFile(`${stateDir}/${marker}.pid`, "utf-8"), 10);
    if (!Number.isFinite(pid) || pid <= 0) {
      return false;
    }
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function commandSucceeds(file: string, args: readonly string[]): Promise<boolean> {
  try {
    await execFileAsync(file, args, { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function isRunning(stateDir: string, spec: StackServiceSpec): Promise<boolean> {
  if (spec.type === "shell" && spec.marker) {
    return isPidAlive(stateDir, spec.marker);
  }
  if (spec.type === "docker" && spec.dockerContainer) {
    return commandSucceeds("docker", ["inspect", "-f", "{{.State.Running}}", spec.dockerContainer]);
  }
  if (spec.type === "systemd" && spec.systemdService) {
    return commandSucceeds("systemctl", ["is-active", "--quiet", spec.systemdService]);
  }
  return false;
}

async function checkHealth(spec: StackServiceSpec, running: boolean): Promise<boolean | null> {
  if (!running || !spec.health) {
    return null;
  }
  const args = ["-fsS", "--max-time", "4"];
  if (spec.health.authUsername && spec.health.authEnv) {
    const password = process.env[spec.health.authEnv];
    if (password) {
      args.push("-u", `${spec.health.authUsername}:${password}`);
    }
  }
  args.push(spec.health.url);
  return commandSucceeds("curl", args);
}

async function readVersion(command: string | undefined, running: boolean): Promise<string | null> {
  if (!running || !command) {
    return null;
  }
  try {
    const { stdout } = await execFileAsync("bash", ["-lc", command], { timeout: 5000 });
    const version = stdout
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1);
    return version ? (version.length > 120 ? `${version.slice(0, 117)}...` : version) : null;
  } catch {
    return null;
  }
}

async function checkService(stateDir: string, spec: StackServiceSpec): Promise<ServiceStatus> {
  const running = await isRunning(stateDir, spec);
  const [healthy, version] = await Promise.all([
    checkHealth(spec, running),
    readVersion(spec.versionCommand, running),
  ]);
  return { id: spec.id, name: spec.name, enabled: true, running, healthy, version };
}

export async function checkStackServices(
  options: CheckStackServicesOptions = {},
): Promise<ServiceStatus[]> {
  try {
    const config = await loadStackServicesConfig({ filePath: options.configFilePath });
    return await Promise.all(config.services.map((service) => checkService(config.stateDir, service)));
  } catch (error) {
    logger.warn("[StackStatus] Failed to check stack services:", error);
    return [];
  }
}
