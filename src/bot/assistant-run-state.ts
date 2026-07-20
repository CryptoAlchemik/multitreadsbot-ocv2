import { logger } from "../utils/logger.js";
import { defaultSessionRoute, sessionRouteKey, type SessionRoute } from "../session/route.js";

export interface AssistantRunStartInfo {
  startedAt: number;
  configuredAgent?: string;
  configuredProviderID?: string;
  configuredModelID?: string;
}

export interface AssistantRunInfo extends AssistantRunStartInfo {
  sessionId: string;
}

class AssistantRunState {
  private readonly runs = new Map<string, AssistantRunInfo>();

  startRun(route: SessionRoute | string, info: AssistantRunStartInfo): void {
    const normalizedRoute = this.normalizeRoute(route);
    if (!normalizedRoute.sessionId) {
      return;
    }

    this.runs.set(sessionRouteKey(normalizedRoute), {
      sessionId: normalizedRoute.sessionId,
      startedAt: info.startedAt,
      configuredAgent: info.configuredAgent,
      configuredProviderID: info.configuredProviderID,
      configuredModelID: info.configuredModelID,
    });

    logger.debug("[AssistantRunState] Started run", {
      sessionRoute: normalizedRoute,
      agent: info.configuredAgent,
      providerID: info.configuredProviderID,
      modelID: info.configuredModelID,
    });
  }

  getRun(route: SessionRoute | string): AssistantRunInfo | null {
    const run = this.runs.get(sessionRouteKey(this.normalizeRoute(route)));
    return run ? { ...run } : null;
  }

  finishRun(route: SessionRoute | string, reason: string): AssistantRunInfo | null {
    const normalizedRoute = this.normalizeRoute(route);
    const key = sessionRouteKey(normalizedRoute);
    const run = this.runs.get(key) ?? null;
    if (!run) {
      return null;
    }

    this.runs.delete(key);
    logger.debug("[AssistantRunState] Finished run", { sessionRoute: normalizedRoute, reason });
    return { ...run };
  }

  clearRun(route: SessionRoute | string, reason: string): void {
    const normalizedRoute = this.normalizeRoute(route);
    if (!this.runs.delete(sessionRouteKey(normalizedRoute))) {
      return;
    }

    logger.debug("[AssistantRunState] Cleared run", { sessionRoute: normalizedRoute, reason });
  }

  clearAll(reason: string): void {
    if (this.runs.size === 0) {
      return;
    }

    logger.debug("[AssistantRunState] Cleared all runs", { count: this.runs.size, reason });
    this.runs.clear();
  }

  __resetForTests(): void {
    this.runs.clear();
  }

  private normalizeRoute(route: SessionRoute | string): SessionRoute {
    return typeof route === "string" ? defaultSessionRoute(route) : route;
  }
}

export const assistantRunState = new AssistantRunState();
