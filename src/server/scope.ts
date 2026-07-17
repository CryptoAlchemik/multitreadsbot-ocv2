import { GLOBAL_SCOPE_KEY } from "../bot/scope.js";
import { getSelectedServerId, setSelectedServerId } from "../settings/manager.js";

export function getCurrentServerId(scopeKey: string = GLOBAL_SCOPE_KEY): string {
  return getSelectedServerId(scopeKey) ?? "default";
}

export function setCurrentServerId(
  serverId: string,
  scopeKey: string = GLOBAL_SCOPE_KEY,
): void {
  setSelectedServerId(serverId, scopeKey);
}
