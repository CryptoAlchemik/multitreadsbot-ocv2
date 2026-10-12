import { serverManagementManager } from "../server/management.js";
import { isRemoteStackServer, remoteServerAvailabilityManager } from "../server/availability.js";
import type { ServerConfig } from "../server/types.js";
import { logger } from "../utils/logger.js";
import { checkStackServices, type ServiceStatus } from "./stack-status.js";

interface StackStatusJson {
  services?: ServiceStatus[];
}

export interface StackServicesScope {
  readonly chatId: number;
  readonly threadId: number | null;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function parseTextStackStatus(stdout: string): ServiceStatus[] {
  const services: ServiceStatus[] = [];
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let index = 0; index < lines.length; index += 1) {
    const nameLine = lines[index];
    if (!nameLine?.endsWith(":")) {
      continue;
    }

    const name = nameLine.slice(0, -1);
    const state = lines[index + 1]?.toLowerCase() ?? "";
    index += 1;

    if (state.includes("disabled in stack")) {
      continue;
    }

    services.push({
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || name,
      name,
      enabled: true,
      running: state.startsWith("running") || state.startsWith("use systemctl status"),
      healthy: null,
      version: state.startsWith("running") ? state.replace(/^running\s+/, "") : null,
    });
  }

  return services;
}

export function parseStackStatus(stdout: string | undefined): ServiceStatus[] {
  if (!stdout) {
    return [];
  }

  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return parseTextStackStatus(trimmed);
  }

  try {
    const parsed = JSON.parse(trimmed) as StackStatusJson;
    return Array.isArray(parsed.services) ? parsed.services : [];
  } catch (error) {
    logger.warn("[StackServices] Could not parse stack status JSON", error);
    return parseTextStackStatus(trimmed);
  }
}

export async function fetchStackServices(
  server: ServerConfig,
  scope: StackServicesScope | null,
): Promise<ServiceStatus[]> {
  const useLegacyLocalStackCheck =
    server.management.mode === "stack" &&
    !server.management.sshAlias &&
    server.management.statusFormat !== "json";
  if (useLegacyLocalStackCheck) {
    return await withTimeout(checkStackServices(), 5000, "local stack status");
  }

  const result = await withTimeout(
    isRemoteStackServer(server) && scope
      ? remoteServerAvailabilityManager.run(server, "status", scope).then((availability) => {
          if (availability.kind === "unavailable") {
            throw new Error("Remote server is unavailable");
          }
          return availability.result;
        })
      : serverManagementManager.run(server, "status"),
    7000,
    `stack status for ${server.id}`,
  );
  return parseStackStatus(result.stdout);
}

function normalizeServiceKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Resolves user input (service id or the display name shown in /status) to a stack service id.
 */
export function resolveStackServiceId(
  input: string,
  services: readonly ServiceStatus[],
): string | null {
  const query = input.trim();
  if (!query) {
    return null;
  }
  const lowered = query.toLowerCase();
  const exact = services.find(
    (service) => service.id.toLowerCase() === lowered || service.name.toLowerCase() === lowered,
  );
  if (exact) {
    return exact.id;
  }
  const normalized = normalizeServiceKey(query);
  const loose = services.find(
    (service) =>
      normalizeServiceKey(service.id) === normalized || normalizeServiceKey(service.name) === normalized,
  );
  return loose?.id ?? null;
}
