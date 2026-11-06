import type { Api } from "grammy";
import type { FormInfo } from "@opencode/client";
import { questionManager } from "../question/manager.js";
import { isScheduledTaskSessionIgnored } from "../scheduled-task/session-ignore.js";
import { getClientForServer } from "../server/client-scope.js";
import type { SessionRoute } from "../session/route.js";
import { TOPIC_SESSION_STATUS } from "../settings/manager.js";
import { isLocationGone } from "../opencode/prompt-submit-error.js";
import { listAllTopicBindings } from "../topic/manager.js";
import { logger } from "../utils/logger.js";
import { withTimeout } from "../utils/with-timeout.js";
import { wasQuestionClosed } from "./handlers/question.js";

const RECOVERY_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;
const STUCK_RUN_MS = 60_000;

export interface QuestionRecoveryOptions {
  readonly serverId?: string;
}

/** Shows a recovered pending form exactly like a freshly created one. */
export type RecoveredFormHandler = (recovered: {
  readonly route: SessionRoute;
  readonly directory: string;
  readonly form: FormInfo;
}) => void | Promise<void>;

interface ActiveRun {
  readonly startedAt: number;
  promise: Promise<void>;
}

interface BoundSession {
  readonly sessionId: string;
  readonly directory: string;
  readonly scopeKey: string;
}

let activeRun: ActiveRun | null = null;
let queuedRerun: QuestionRecoveryOptions | null = null;
let intervalId: ReturnType<typeof setInterval> | null = null;
let showForm: RecoveredFormHandler | null = null;
const unreachableServers = new Set<string>();
const goneSessionIds = new Set<string>();

function serverIdOf(serverId: string | undefined): string {
  return serverId || "default";
}

export function resetQuestionRecoveryState(): void {
  activeRun = null;
  queuedRerun = null;
  unreachableServers.clear();
  goneSessionIds.clear();
}

function reportServerProblem(serverId: string, message: string, details: object): void {
  if (unreachableServers.has(serverId)) {
    logger.debug(message, { serverId, ...details });
    return;
  }

  unreachableServers.add(serverId);
  logger.warn(message, { serverId, ...details });
}

function collectSessionsByServer(serverId?: string): Map<string, BoundSession[]> {
  const sessionsByServer = new Map<string, BoundSession[]>();
  for (const binding of listAllTopicBindings()) {
    const bindingServerId = serverIdOf(binding.serverId);
    if (
      (serverId && bindingServerId !== serverId) ||
      binding.status !== TOPIC_SESSION_STATUS.ACTIVE ||
      !binding.projectWorktree ||
      isScheduledTaskSessionIgnored(binding.sessionId)
    ) {
      continue;
    }

    const sessions = sessionsByServer.get(bindingServerId) ?? [];
    sessions.push({
      sessionId: binding.sessionId,
      directory: binding.projectWorktree,
      scopeKey: binding.scopeKey,
    });
    sessionsByServer.set(bindingServerId, sessions);
  }

  return sessionsByServer;
}

function shouldShow(form: FormInfo, scopeKey: string): boolean {
  return (
    !wasQuestionClosed(form.id) &&
    questionManager.findScopeKeysByRequestID(form.id).length === 0 &&
    (!questionManager.isActive(scopeKey) || questionManager.isDetached(scopeKey))
  );
}

async function recoverServer(serverId: string, sessions: ReadonlyArray<BoundSession>): Promise<void> {
  const { client } = await withTimeout(() => getClientForServer(serverId), REQUEST_TIMEOUT_MS);

  let complete = true;
  await Promise.all(
    sessions.map(async (session) => {
      if (goneSessionIds.has(session.sessionId)) {
        return;
      }

      try {
        const forms = await withTimeout(
          (signal) => client.session.form.list({ sessionID: session.sessionId }, { signal }),
          REQUEST_TIMEOUT_MS,
        );
        const form = forms.find(
          (candidate) =>
            candidate.sessionID === session.sessionId && shouldShow(candidate, session.scopeKey),
        );
        if (!form || !showForm) {
          return;
        }

        logger.info(
          `[QuestionRecovery] Showing pending form: formID=${form.id}, sessionId=${session.sessionId}, serverId=${serverId}`,
        );
        await showForm({
          route: { serverId, sessionId: session.sessionId },
          directory: session.directory,
          form,
        });
      } catch (error) {
        if (isLocationGone(error)) {
          goneSessionIds.add(session.sessionId);
          logger.warn("[QuestionRecovery] Session project directory no longer exists, skipping session", {
            sessionId: session.sessionId,
            directory: session.directory,
            serverId,
          });
          return;
        }

        complete = false;
        reportServerProblem(serverId, "[QuestionRecovery] Failed to recover session forms", {
          sessionId: session.sessionId,
          error,
        });
      }
    }),
  );

  if (complete && unreachableServers.delete(serverId)) {
    logger.info(`[QuestionRecovery] Server reachable again: serverId=${serverId}`);
  }
}

async function runRecovery(options: QuestionRecoveryOptions): Promise<void> {
  const servers = Array.from(collectSessionsByServer(options.serverId));
  const results = await Promise.allSettled(
    servers.map(([serverId, sessions]) => recoverServer(serverId, sessions)),
  );

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      reportServerProblem(servers[index][0], "[QuestionRecovery] Failed to recover server", {
        error: result.reason,
      });
    }
  });
}

async function drainRuns(options: QuestionRecoveryOptions, run: ActiveRun): Promise<void> {
  let next: QuestionRecoveryOptions | null = options;
  while (next) {
    queuedRerun = null;
    try {
      await runRecovery(next);
    } catch (error) {
      logger.error("[QuestionRecovery] Recovery run failed", error);
    }
    next = activeRun === run ? queuedRerun : null;
  }
}

/**
 * Show pending server-side forms of bound sessions that have no Telegram prompt (for example after
 * a bot restart). Calls during an active run share it and schedule one more run right after.
 * Never throws.
 */
export function recoverPendingQuestions(options: QuestionRecoveryOptions = {}): Promise<void> {
  if (activeRun) {
    if (Date.now() - activeRun.startedAt < STUCK_RUN_MS) {
      queuedRerun = !queuedRerun
        ? options
        : queuedRerun.serverId === options.serverId
          ? queuedRerun
          : {};
      return activeRun.promise;
    }

    logger.warn("[QuestionRecovery] Previous recovery run looks stuck, starting a new one");
  }

  const run: ActiveRun = { startedAt: Date.now(), promise: Promise.resolve() };
  activeRun = run;
  run.promise = drainRuns(options, run).finally(() => {
    if (activeRun === run) {
      activeRun = null;
    }
  });
  return run.promise;
}

export function startQuestionRecovery(getApi: () => Api | null, handler: RecoveredFormHandler): void {
  stopQuestionRecovery();
  showForm = handler;

  const tick = (): void => {
    if (getApi()) {
      void recoverPendingQuestions();
    }
  };

  tick();
  intervalId = setInterval(tick, RECOVERY_INTERVAL_MS);
  intervalId.unref?.();
}

export function stopQuestionRecovery(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
  showForm = null;
}
