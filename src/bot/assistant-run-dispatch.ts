import { assistantRunState } from "./assistant-run-state.js";
import type { SessionRoute } from "../session/route.js";

export function startAssistantRun(
  route: SessionRoute,
  info: { agent?: string; model?: { providerID: string; modelID: string }; startedAt?: number },
): void {
  assistantRunState.startRun(route, {
    startedAt: info.startedAt ?? Date.now(),
    configuredAgent: info.agent,
    configuredProviderID: info.model?.providerID,
    configuredModelID: info.model?.modelID,
  });
}

export function clearAssistantRun(route: SessionRoute, reason: string): void {
  assistantRunState.clearRun(route, reason);
}
