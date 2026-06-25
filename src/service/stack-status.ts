import { promises as fs } from "fs";
import { exec } from "child_process";
import { promisify } from "util";
import { logger } from "../utils/logger.js";

const execAsync = promisify(exec);

const STATE_DIR = "/run/opencode-stack";
const APP_NAME = "opencode-stack";

export interface ServiceStatus {
  name: string;
  running: boolean;
  /** HTTP endpoint health — null when not applicable or check skipped */
  healthy: boolean | null;
}

interface ServiceSpec {
  name: string;
  marker?: string;
  healthUrl?: string;
  healthAuth?: string;
  dockerContainer?: string;
}

const SERVICES: ServiceSpec[] = [
  {
    name: "opencode-server",
    marker: `${APP_NAME}.opencode-server`,
    healthUrl: "http://127.0.0.1:4416/healthz",
    healthAuth: `opencode:${process.env.OPENCODE_SERVER_PASSWORD ?? ""}`,
  },
  {
    name: "telegram-bot",
    marker: `${APP_NAME}.telegram-bot`,
  },
  {
    name: "telegram-bot-ocsingle",
    marker: `${APP_NAME}.telegram-bot-ocsingle`,
  },
  {
    name: "cli-proxy-api",
    dockerContainer: "cli-proxy-api",
    healthUrl: "http://127.0.0.1:8317/healthz",
  },
  {
    name: "cli-tg-bot",
    marker: `${APP_NAME}.cli-tg-bot`,
  },
];

async function isPidAlive(marker: string): Promise<boolean> {
  const pidFile = `${STATE_DIR}/${marker}.pid`;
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

async function checkService(spec: ServiceSpec): Promise<ServiceStatus> {
  let running = false;

  if (spec.marker) {
    running = await isPidAlive(spec.marker);
  } else if (spec.dockerContainer) {
    running = await isDockerRunning(spec.dockerContainer);
  }

  let healthy: boolean | null = null;
  if (spec.healthUrl && running) {
    healthy = await httpOk(spec.healthUrl, spec.healthAuth);
  }

  return { name: spec.name, running, healthy };
}

export async function checkStackServices(): Promise<ServiceStatus[]> {
  try {
    return await Promise.all(SERVICES.map(checkService));
  } catch (err) {
    logger.warn("[StackStatus] Failed to check stack services:", err);
    return [];
  }
}
