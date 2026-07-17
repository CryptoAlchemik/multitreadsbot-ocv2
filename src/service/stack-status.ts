import { promises as fs } from "fs";
import { exec } from "child_process";
import { promisify } from "util";
import { logger } from "../utils/logger.js";
import { loadStackServicesConfig, type StackServiceSpec } from "./stack-config.js";

const execAsync = promisify(exec);

export interface ServiceStatus {
  id: string;
  name: string;
  enabled: boolean;
  running: boolean;
  /** HTTP endpoint health — null when not applicable or check skipped */
  healthy: boolean | null;
  disabledReason?: string;
}

export interface CheckStackServicesOptions {
  configFilePath?: string;
}

async function isPidAlive(stateDir: string, marker: string): Promise<boolean> {
  const pidFile = `${stateDir}/${marker}.pid`;
  try {
    const raw = await fs.readFile(pidFile, "utf-8");
    const pid = parseInt(raw.trim(), 10);
    if (!Number.isFinite(pid) || pid <= 0) {
      return false;
    }
    // Signal 0 checks existence without killing
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function isDockerRunning(container: string): Promise<boolean> {
  try {
    const { stdout } = await execAsync(
      `docker inspect -f '{{.State.Running}}' ${container}`,
      { timeout: 3000 },
    );
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

function getHealthAuth(spec: StackServiceSpec): string | undefined {
  if (!spec.health?.authUsername || !spec.health.authEnv) {
    return undefined;
  }

  const password = process.env[spec.health.authEnv];
  return password ? `${spec.health.authUsername}:${password}` : undefined;
}

async function httpOk(url: string, auth?: string): Promise<boolean> {
  const authFlag = auth ? `-u "${auth}"` : "";
  try {
    await execAsync(`curl -fsS --max-time 4 ${authFlag} "${url}"`, {
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

async function checkService(stateDir: string, spec: StackServiceSpec): Promise<ServiceStatus> {
  if (!spec.enabled) {
    return {
      id: spec.id,
      name: spec.name,
      enabled: false,
      running: false,
      healthy: null,
      disabledReason: spec.disabledReason,
    };
  }

  let running = false;

  if (spec.type === "shell" && spec.marker) {
    running = await isPidAlive(stateDir, spec.marker);
  } else if (spec.type === "docker" && spec.dockerContainer) {
    running = await isDockerRunning(spec.dockerContainer);
  }

  let healthy: boolean | null = null;
  if (spec.health?.type === "http" && running) {
    healthy = await httpOk(spec.health.url, getHealthAuth(spec));
  }

  return { id: spec.id, name: spec.name, enabled: true, running, healthy };
}

export async function checkStackServices(
  options: CheckStackServicesOptions = {},
): Promise<ServiceStatus[]> {
  try {
    const config = await loadStackServicesConfig({ filePath: options.configFilePath });
    return await Promise.all(config.services.map((service) => checkService(config.stateDir, service)));
  } catch (err) {
    logger.warn("[StackStatus] Failed to check stack services:", err);
    return [];
  }
}
