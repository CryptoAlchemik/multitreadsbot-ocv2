import { GLOBAL_SCOPE_KEY } from "../bot/scope.js";
import { getSelectedServerId, setSelectedServerId } from "../settings/manager.js";
import { logger } from "../utils/logger.js";
import { loadServerRegistry, type ServerRegistry } from "./registry.js";

export function getCurrentServerId(scopeKey: string = GLOBAL_SCOPE_KEY): string {
  return getSelectedServerId(scopeKey) ?? "default";
}

export function setCurrentServerId(
  serverId: string,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  setSelectedServerId(serverId, scopeKey);
}

export async function resolveCurrentServerId(
  scopeKey: string = GLOBAL_SCOPE_KEY,
  registry?: ServerRegistry,
): Promise<string> {
  const serverRegistry = registry ?? await loadServerRegistry();
  const serverId = getSelectedServerId(scopeKey);
  if (!serverId) {
    return serverRegistry.getDefaultServer().id;
  }

  if (serverRegistry.hasServer(serverId)) {
    return serverId;
  }

  const defaultServer = serverRegistry.getDefaultServer();
  logger.warn("[ServerScope] Saved server selection is no longer configured; using default", {
    scopeKey,
    serverId,
    defaultServerId: defaultServer.id,
  });
  setCurrentServerId(defaultServer.id, scopeKey);
  return defaultServer.id;
}
