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
  rootTokens?: AssistantRunTokens;
  childTokens?: AssistantRunTokens;
  childSessionIds?: string[];
  rootModelIDs?: string[];
  childModelIDs?: string[];
}

interface RunState extends AssistantRunInfo {
  processedKeys: Set<string>;
  descendants: Set<string>;
  rootModels: Set<string>;
  childModels: Set<string>;
}

export interface AssistantRunTokens {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AssistantRunObservation {
  sessionId: string;
  modelID?: string;
  providerID?: string;
  tokens?: Partial<AssistantRunTokens>;
  eventId?: string;
}

const emptyTokens = (): AssistantRunTokens => ({
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
});

export class AssistantRunState {
  private readonly runs = new Map<string, RunState>();

  startRun(route: SessionRoute | string, info: AssistantRunStartInfo): void {
    const normalizedRoute = this.normalizeRoute(route);
    if (!normalizedRoute.sessionId) {
      return;
    }

    const key = sessionRouteKey(normalizedRoute);
    if (this.runs.has(key))
      logger.warn("[AssistantRunState] Replacing stale run", { sessionRoute: normalizedRoute });
    this.runs.set(key, {
      sessionId: normalizedRoute.sessionId,
      startedAt: info.startedAt,
      configuredAgent: info.configuredAgent,
      configuredProviderID: info.configuredProviderID,
      configuredModelID: info.configuredModelID,
      processedKeys: new Set(),
      descendants: new Set(),
      rootModels: new Set(),
      childModels: new Set(),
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
    return run ? this.snapshot(run) : null;
  }

  observeStepStarted(route: SessionRoute | string, observation: AssistantRunObservation): void {
    this.observe(route, observation, false);
  }

  observeStepEnded(route: SessionRoute | string, observation: AssistantRunObservation): void {
    this.observe(route, observation, true);
  }

  setObservedAgent(route: SessionRoute | string, agent: string, sessionId?: string): void {
    const run = this.runs.get(sessionRouteKey(this.normalizeRoute(route)));
    if (!run) return;
    if (sessionId !== undefined && sessionId !== run.sessionId) return;
    run.configuredAgent = agent;
  }

  observeChildSession(
    route: SessionRoute | string,
    sessionId: string,
    info: Pick<AssistantRunObservation, "modelID" | "providerID"> = {},
  ): void {
    const run = this.runs.get(sessionRouteKey(this.normalizeRoute(route)));
    if (!run || sessionId === run.sessionId) return;
    run.descendants.add(sessionId);
    run.childSessionIds = [...run.descendants];
    if (info.modelID) this.addModel(run, true, info.modelID);
  }

  private observe(
    route: SessionRoute | string,
    observation: AssistantRunObservation,
    ended: boolean,
  ): void {
    const run = this.runs.get(sessionRouteKey(this.normalizeRoute(route)));
    if (!run) return;
    const child = observation.sessionId !== run.sessionId;
    if (child) {
      run.descendants.add(observation.sessionId);
      run.childSessionIds = [...run.descendants];
    }
    if (observation.modelID) this.addModel(run, child, observation.modelID);
    if (!ended || !observation.eventId) return;
    const eventKey = `${observation.sessionId}\u0000${observation.eventId}`;
    if (run.processedKeys.has(eventKey)) return;
    run.processedKeys.add(eventKey);
    const usage = child ? (run.childTokens ??= emptyTokens()) : (run.rootTokens ??= emptyTokens());
    for (const key of Object.keys(emptyTokens()) as (keyof AssistantRunTokens)[])
      usage[key] += Math.max(0, observation.tokens?.[key] ?? 0);
  }

  private addModel(run: RunState, child: boolean, model: string): void {
    const membership = child ? run.childModels : run.rootModels;
    if (!membership.has(model)) membership.add(model);
    const models = child ? (run.childModelIDs ??= []) : (run.rootModelIDs ??= []);
    if (!models.includes(model)) models.push(model);
  }

  private snapshot(run: RunState): AssistantRunInfo {
    const publicRun = { ...run } as AssistantRunInfo;
    delete (publicRun as Partial<RunState>).processedKeys;
    delete (publicRun as Partial<RunState>).descendants;
    delete (publicRun as Partial<RunState>).rootModels;
    delete (publicRun as Partial<RunState>).childModels;
    return {
      ...publicRun,
      rootTokens: run.rootTokens && { ...run.rootTokens },
      childTokens: run.childTokens && { ...run.childTokens },
      childSessionIds: run.childSessionIds && [...run.childSessionIds],
      rootModelIDs: run.rootModelIDs && [...run.rootModelIDs],
      childModelIDs: run.childModelIDs && [...run.childModelIDs],
    };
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
    return this.snapshot(run);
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
