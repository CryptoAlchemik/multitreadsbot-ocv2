import { logger } from "../utils/logger.js";
import type { Question } from "../question/types.js";
import type { PermissionRequest } from "../permission/types.js";
import type {
  SessionRetryInfo,
  SubagentInfo,
  ToolFileInfo,
  ToolInfo,
} from "../summary/aggregator.js";
import {
  defaultSessionRoute,
  sessionRouteKey,
  type SessionRoute,
} from "../session/route.js";
import { classifyTelegramDeliveryError } from "./utils/send-with-markdown-fallback.js";

interface SessionOutputActionBase {
  readonly sessionRoute?: SessionRoute;
  readonly sessionId: string;
}

export type SessionOutputAction =
  | (SessionOutputActionBase & {
      kind: "assistant_update";
      messageId: string;
      text: string;
    })
  | (SessionOutputActionBase & {
      kind: "assistant_complete";
      messageId: string;
      text: string;
    })
  | (SessionOutputActionBase & {
      kind: "tool";
      toolInfo: ToolInfo;
      visibleToUser: boolean;
    })
  | (SessionOutputActionBase & {
      kind: "subagent";
      subagents: SubagentInfo[];
      visibleToUser: boolean;
    })
  | (SessionOutputActionBase & {
      kind: "tool_file";
      fileInfo: ToolFileInfo;
    })
  | (SessionOutputActionBase & {
      kind: "question";
      questions: Question[];
      requestId: string;
    })
  | (SessionOutputActionBase & {
      kind: "permission";
      request: PermissionRequest;
    })
  | (SessionOutputActionBase & {
      kind: "thinking";
      visibleToUser: boolean;
    })
  | (SessionOutputActionBase & {
      kind: "session_idle";
    })
  | (SessionOutputActionBase & {
      kind: "session_error";
      message: string;
    })
  | (SessionOutputActionBase & {
      kind: "session_retry";
      retryInfo: SessionRetryInfo;
    });

interface SessionOutputActionHandlers {
  onAssistantUpdate: (
    action: Extract<SessionOutputAction, { kind: "assistant_update" }>,
  ) => Promise<void>;
  onAssistantComplete: (
    action: Extract<SessionOutputAction, { kind: "assistant_complete" }>,
  ) => Promise<void>;
  onTool: (action: Extract<SessionOutputAction, { kind: "tool" }>) => Promise<void>;
  onSubagent: (action: Extract<SessionOutputAction, { kind: "subagent" }>) => Promise<void>;
  onToolFile: (action: Extract<SessionOutputAction, { kind: "tool_file" }>) => Promise<void>;
  onQuestion: (action: Extract<SessionOutputAction, { kind: "question" }>) => Promise<void>;
  onPermission: (action: Extract<SessionOutputAction, { kind: "permission" }>) => Promise<void>;
  onThinking: (action: Extract<SessionOutputAction, { kind: "thinking" }>) => Promise<void>;
  onSessionError: (
    action: Extract<SessionOutputAction, { kind: "session_error" }>,
  ) => Promise<void>;
  onSessionRetry: (
    action: Extract<SessionOutputAction, { kind: "session_retry" }>,
  ) => Promise<void>;
}

interface SessionOutputCoordinatorOptions {
  settleMs: number;
  onFinalizeSession: (
    sessionRoute: SessionRoute | string,
    pendingCompletionText: string | null,
  ) => Promise<boolean>;
  onFinalDeliveryCommitted: (sessionRoute: SessionRoute | string) => Promise<void>;
  handlers: SessionOutputActionHandlers;
}

interface PendingAssistantCompletion {
  messageId: string;
  text: string;
  version: number;
}

const MAX_FINAL_DELIVERY_ATTEMPTS = 5;

export class SessionOutputCoordinator {
  private readonly settleMs: number;
  private readonly onFinalizeSession: (
    sessionRoute: SessionRoute | string,
    pendingCompletionText: string | null,
  ) => Promise<boolean>;
  private readonly onFinalDeliveryCommitted: (sessionRoute: SessionRoute | string) => Promise<void>;
  private readonly handlers: SessionOutputActionHandlers;
  private readonly sessionTasks = new Map<string, Promise<void>>();
  private readonly finalDeliveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingFinalDeliveries = new Set<string>();
  private readonly pendingAssistantCompletions = new Map<string, PendingAssistantCompletion[]>();
  private readonly activityVersions = new Map<string, number>();
  private readonly finalDeliveryAttempts = new Map<string, number>();
  private readonly idleDeliveryCommitted = new Set<string>();
  // Monotonic across all routes, so versions never repeat while a delivery is in flight.
  private completionSequence = 0;

  constructor(options: SessionOutputCoordinatorOptions) {
    this.settleMs = options.settleMs;
    this.onFinalizeSession = options.onFinalizeSession;
    this.onFinalDeliveryCommitted = options.onFinalDeliveryCommitted;
    this.handlers = options.handlers;
  }

  dispatch(action: SessionOutputAction): void {
    const sessionRoute = this.resolveRoute(action);
    const routeKey = sessionRouteKey(sessionRoute);
    const scheduleLateCompletion =
      action.kind === "assistant_complete" && this.idleDeliveryCommitted.has(routeKey);
    if (this.shouldMarkActivity(action)) {
      this.markActivity(sessionRoute);
    }

    switch (action.kind) {
      case "assistant_update":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onAssistantUpdate(action);
        });
        return;
      case "assistant_complete":
        this.trackAssistantCompletion(sessionRoute, action.messageId, action.text);
        if (scheduleLateCompletion) {
          this.scheduleFinalDelivery(sessionRoute);
        }
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onAssistantComplete(action);
        });
        return;
      case "tool":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onTool(action);
        });
        return;
      case "subagent":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onSubagent(action);
        });
        return;
      case "tool_file":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onToolFile(action);
        });
        return;
      case "question":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onQuestion(action);
        });
        return;
      case "permission":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onPermission(action);
        });
        return;
      case "thinking":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onThinking(action);
        });
        return;
      case "session_idle":
        this.scheduleFinalDelivery(sessionRoute);
        return;
      case "session_error":
        this.clearSession(sessionRoute);
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onSessionError(action);
        });
        return;
      case "session_retry":
        this.enqueue(sessionRoute, async () => {
          await this.handlers.onSessionRetry(action);
        });
        return;
    }
  }

  enqueue(sessionRoute: SessionRoute | string, task: () => Promise<void>): void {
    void this.enqueueTask(this.normalizeRoute(sessionRoute), task);
  }

  async flushPendingFinalDelivery(sessionRoute: SessionRoute | string): Promise<boolean> {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    if (!this.pendingFinalDeliveries.has(routeKey)) {
      return false;
    }

    this.clearFinalDeliveryTimer(normalizedRoute);
    return await this.enqueueTask(normalizedRoute, async () => await this.runFinalDelivery(normalizedRoute));
  }

  getPendingCompletion(sessionRoute: SessionRoute | string): PendingAssistantCompletion | null {
    const queue = this.pendingAssistantCompletions.get(
      sessionRouteKey(this.normalizeRoute(sessionRoute)),
    );
    const latest = queue?.at(-1);
    return latest ? { ...latest } : null;
  }

  getPendingCompletions(sessionRoute: SessionRoute | string): PendingAssistantCompletion[] {
    const queue = this.pendingAssistantCompletions.get(
      sessionRouteKey(this.normalizeRoute(sessionRoute)),
    );
    return (queue ?? []).map((completion) => ({ ...completion }));
  }

  private enqueueTask<T>(sessionRoute: SessionRoute, task: () => Promise<T>): Promise<T> {
    const routeKey = sessionRouteKey(sessionRoute);
    const previousTask: Promise<unknown> = this.sessionTasks.get(routeKey) ?? Promise.resolve();
    const nextTask = previousTask
      .catch(() => undefined)
      .then(() => task())
      .catch((error) => {
        const errorCode = Reflect.get(Object(error), "error_code");
        logger.error("[Bot] Session delivery task failed", {
          sessionRoute,
          errorName: error instanceof Error ? error.name : typeof error,
          errorCategory: classifyTelegramDeliveryError(error),
          ...(typeof errorCode === "number" ? { error_code: errorCode } : {}),
        });
        throw error;
      })
      .finally(() => {
        if (this.sessionTasks.get(routeKey) === trackedTask) {
          this.sessionTasks.delete(routeKey);
        }
      });

    const trackedTask = nextTask.then(() => undefined).catch(() => undefined);
    this.sessionTasks.set(routeKey, trackedTask);
    return nextTask;
  }

  markActivity(sessionRoute: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId) {
      return;
    }

    const routeKey = sessionRouteKey(normalizedRoute);
    this.idleDeliveryCommitted.delete(routeKey);
    const nextVersion = (this.activityVersions.get(routeKey) ?? 0) + 1;
    this.activityVersions.set(routeKey, nextVersion);

    if (!this.pendingFinalDeliveries.has(routeKey)) {
      return;
    }

    // An exhausted route restarts on new activity with a fresh budget; otherwise the first failure
    // after the restart would exhaust it again. Below the limit the bound keeps counting.
    if ((this.finalDeliveryAttempts.get(routeKey) ?? 0) >= MAX_FINAL_DELIVERY_ATTEMPTS) {
      this.finalDeliveryAttempts.delete(routeKey);
    }
    this.clearFinalDeliveryTimer(normalizedRoute);
    this.scheduleFinalDelivery(normalizedRoute);
  }

  scheduleFinalDelivery(sessionRoute: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    if (!normalizedRoute.sessionId) {
      return;
    }

    const routeKey = sessionRouteKey(normalizedRoute);
    this.pendingFinalDeliveries.add(routeKey);
    this.clearFinalDeliveryTimer(normalizedRoute);
    const expectedVersion = this.activityVersions.get(routeKey) ?? 0;

    const timer = setTimeout(() => {
      this.finalDeliveryTimers.delete(routeKey);
      void this.enqueueTask(normalizedRoute, async () => {
        if (!this.pendingFinalDeliveries.has(routeKey)) {
          return false;
        }

        const currentVersion = this.activityVersions.get(routeKey) ?? 0;
        if (currentVersion !== expectedVersion) {
          this.scheduleFinalDelivery(normalizedRoute);
          return false;
        }

        return await this.runFinalDelivery(normalizedRoute);
      });
    }, this.settleMs);

    this.finalDeliveryTimers.set(routeKey, timer);
  }

  cancelFinalDelivery(sessionRoute: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    const routeKey = sessionRouteKey(normalizedRoute);
    this.clearFinalDeliveryTimer(normalizedRoute);
    this.pendingFinalDeliveries.delete(routeKey);
    this.finalDeliveryAttempts.delete(routeKey);
    this.activityVersions.delete(routeKey);
    this.idleDeliveryCommitted.delete(routeKey);
  }

  clearSession(sessionRoute: SessionRoute | string): void {
    const normalizedRoute = this.normalizeRoute(sessionRoute);
    this.cancelFinalDelivery(normalizedRoute);
    this.pendingAssistantCompletions.delete(sessionRouteKey(normalizedRoute));
  }

  clearAll(): void {
    for (const timer of this.finalDeliveryTimers.values()) {
      clearTimeout(timer);
    }

    this.finalDeliveryTimers.clear();
    this.pendingFinalDeliveries.clear();
    this.pendingAssistantCompletions.clear();
    this.activityVersions.clear();
    this.finalDeliveryAttempts.clear();
    this.idleDeliveryCommitted.clear();
  }

  private clearFinalDeliveryTimer(sessionRoute: SessionRoute): void {
    const routeKey = sessionRouteKey(sessionRoute);
    const timer = this.finalDeliveryTimers.get(routeKey);
    if (!timer) {
      return;
    }

    clearTimeout(timer);
    this.finalDeliveryTimers.delete(routeKey);
  }

  private trackAssistantCompletion(sessionRoute: SessionRoute, messageId: string, text: string): void {
    const normalizedText = text.trim();
    if (!sessionRoute.sessionId || !normalizedText) {
      return;
    }

    const routeKey = sessionRouteKey(sessionRoute);
    const queue = this.pendingAssistantCompletions.get(routeKey) ?? [];
    this.completionSequence += 1;
    const version = this.completionSequence;
    const existingIndex = queue.findIndex((completion) => completion.messageId === messageId);
    const diagnostics = { sessionRoute, messageId, textLength: normalizedText.length, version };

    if (existingIndex >= 0) {
      // Same OpenCode message: update its own entry in place and keep its position.
      queue[existingIndex] = { messageId, text: normalizedText, version };
      logger.debug("[Bot] Assistant completion overwritten", diagnostics);
    } else {
      // A different message never replaces a pending one; it waits behind it.
      queue.push({ messageId, text: normalizedText, version });
      logger.debug("[Bot] Assistant completion queued", diagnostics);
    }
    this.pendingAssistantCompletions.set(routeKey, queue);
  }

  /** Drops entries delivered by a finalization that saw versions up to `throughVersion`. */
  private removeCompletionsThrough(routeKey: string, throughVersion: number): PendingAssistantCompletion[] {
    const remaining = (this.pendingAssistantCompletions.get(routeKey) ?? []).filter(
      (completion) => completion.version > throughVersion,
    );
    if (remaining.length === 0) {
      this.pendingAssistantCompletions.delete(routeKey);
    } else {
      this.pendingAssistantCompletions.set(routeKey, remaining);
    }
    return remaining;
  }

  private async runFinalDelivery(sessionRoute: SessionRoute): Promise<boolean> {
    const routeKey = sessionRouteKey(sessionRoute);
    const completionSnapshot = this.pendingAssistantCompletions.get(routeKey) ?? [];
    const snapshotVersion = completionSnapshot.reduce(
      (maxVersion, completion) => Math.max(maxVersion, completion.version),
      0,
    );
    logger.debug("[Bot] Running final delivery", {
      sessionRoute,
      hasCompletion: completionSnapshot.length > 0,
      queuedCount: completionSnapshot.length,
    });
    let finalized = false;
    try {
      // The text only tells onFinalizeSession that a completion is queued; it reads the queue itself.
      finalized = await this.onFinalizeSession(
        this.callbackSessionRoute(sessionRoute),
        completionSnapshot.at(-1)?.text ?? null,
      );
    } catch (error) {
      // A thrown finalization is a failed attempt, not a stopped route. Count it like a false
      // result so the retry bound applies and the route keeps a timer while attempts remain.
      logger.warn("[Bot] Final session delivery threw; counting it as a failed attempt", {
        sessionRoute,
        errorName: error instanceof Error ? error.name : typeof error,
        errorCategory: classifyTelegramDeliveryError(error),
        attempts: (this.finalDeliveryAttempts.get(routeKey) ?? 0) + 1,
      });
    }
    if (!finalized) {
      const attempts = (this.finalDeliveryAttempts.get(routeKey) ?? 0) + 1;
      this.finalDeliveryAttempts.set(routeKey, attempts);
      if (attempts >= MAX_FINAL_DELIVERY_ATTEMPTS) {
        logger.error("[Bot] Final session delivery exhausted retries", {
          sessionRoute,
          attempts,
        });
        return false;
      }
      this.scheduleFinalDelivery(sessionRoute);
      return false;
    }

    // Entries queued during this delivery (or never seen by it) stay pending: settle again for them.
    const undelivered = this.removeCompletionsThrough(routeKey, snapshotVersion);
    if (undelivered.length > 0) {
      this.scheduleFinalDelivery(sessionRoute);
      return false;
    }

    this.pendingFinalDeliveries.delete(routeKey);
    this.activityVersions.delete(routeKey);
    this.finalDeliveryAttempts.delete(routeKey);
    if (completionSnapshot.length === 0) {
      this.idleDeliveryCommitted.add(routeKey);
    }
    await this.onFinalDeliveryCommitted(this.callbackSessionRoute(sessionRoute));
    return true;
  }

  private shouldMarkActivity(action: SessionOutputAction): boolean {
    switch (action.kind) {
      case "assistant_update":
      case "assistant_complete":
      case "tool_file":
      case "question":
      case "permission":
        return true;
      case "tool":
      case "subagent":
      case "thinking":
        return action.visibleToUser;
      case "session_retry":
        return true;
      case "session_idle":
      case "session_error":
        return false;
    }
  }

  private normalizeRoute(sessionRoute: SessionRoute | string): SessionRoute {
    return typeof sessionRoute === "string" ? defaultSessionRoute(sessionRoute) : sessionRoute;
  }

  private resolveRoute(action: SessionOutputAction): SessionRoute {
    if (action.sessionRoute) {
      return action.sessionRoute;
    }

    return defaultSessionRoute(action.sessionId);
  }

  private callbackSessionRoute(sessionRoute: SessionRoute): SessionRoute | string {
    return sessionRoute.serverId === "default" ? sessionRoute.sessionId : sessionRoute;
  }
}
