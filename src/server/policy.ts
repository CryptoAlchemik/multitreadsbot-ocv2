import type { ServerConfig } from "./types.js";

const DEFAULT_PROTECTED_ACTIONS: readonly ProtectedServerAction[] = [
  "prompt",
  "stop",
  "restart",
  "service",
];

export type ProtectedServerAction =
  | "prompt"
  | "start"
  | "stop"
  | "restart"
  | "commands"
  | "scheduledTask"
  | "service";

export function requiresServerConfirmation(
  server: ServerConfig,
  action: ProtectedServerAction,
): boolean {
  const protectedActions = server.policy?.protectedActions ?? DEFAULT_PROTECTED_ACTIONS;

  if (server.stage === "prod") {
    return protectedActions.includes(action);
  }

  if (server.policy?.requiresConfirmation === false) {
    return false;
  }

  if (server.policy?.protectedActions) {
    return protectedActions.includes(action);
  }

  return server.policy?.requiresConfirmation === true && protectedActions.includes(action);
}
