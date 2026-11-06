import type { Api } from "grammy";
import { permissionManager } from "../permission/manager.js";
import { fromV2PermissionRequest } from "../permission/types.js";
import { getClientForServer } from "../server/client-scope.js";
import type { SessionRoute } from "../session/route.js";
import { isLocationGone } from "../opencode/prompt-submit-error.js";
import { getSessionRouteTarget, getTopicBindingBySessionId, listAllTopicBindings } from "../topic/manager.js";
import { logger } from "../utils/logger.js";
import { withTimeout as withRequestTimeout } from "../utils/with-timeout.js";
import { dismissPermissionRequest, showPermissionRequest } from "./handlers/permission.js";

const RECOVERY_INTERVAL_MS = 30_000;
const SHOWN_RACE_MARGIN_MS = 2_000;
const REQUEST_TIMEOUT_MS = 5_000;
const STUCK_RUN_MS = 60_000;
const MISS_THRESHOLD = 2;
const MAX_EVENT_DIRECTORIES_PER_SERVER = 50;

export interface PermissionRecoveryOptions {
  readonly serverId?: string;
}

type PendingData = Parameters<typeof fromV2PermissionRequest>[0];

interface ActiveRun {
  readonly startedAt: number;
  promise: Promise<void>;
}

interface LocalPrompt {
  readonly requestID: string;
  readonly sessionID: string;
}

let activeRun: ActiveRun | null = null;
let queuedRerun: PermissionRecoveryOptions | null = null;
let intervalId: ReturnType<typeof setInterval> | null = null;
const eventDirectoriesByServer = new Map<string, Set<string>>();
const missesByRequestId = new Map<string, number>();
const unreachableServers = new Set<string>();
const goneDirectoryKeys = new Set<string>();

function serverIdOf(serverId: string | undefined): string {
  return serverId || "default";
}

function goneDirectoryKey(serverId: string, directory: string): string {
  return `${serverId}\n${directory}`;
}

function normalizeDirectory(directory: string): string {
  return directory.length > 1 ? directory.replace(/\/+$/, "") : directory;
}

/** Remember a directory seen on a server event so recovery also queries it. */
export function notePermissionDirectory(serverId: string | undefined, directory: string | undefined): void {
  if (!directory) {
    return;
  }

  const key = serverIdOf(serverId);
  const directories = eventDirectoriesByServer.get(key) ?? new Set<string>();
  const normalized = normalizeDirectory(directory);
  directories.delete(normalized);
  directories.add(normalized);
  if (directories.size > MAX_EVENT_DIRECTORIES_PER_SERVER) {
    const oldest = directories.values().next().value;
    if (oldest !== undefined) {
      directories.delete(oldest);
    }
  }
  eventDirectoriesByServer.set(key, directories);
}

export function resetPermissionRecoveryState(): void {
  activeRun = null;
  queuedRerun = null;
  eventDirectoriesByServer.clear();
  missesByRequestId.clear();
  unreachableServers.clear();
  goneDirectoryKeys.clear();
}

function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return withRequestTimeout(run, REQUEST_TIMEOUT_MS);
}

function collectDirectoriesByServer(serverId?: string): Map<string, Set<string>> {
  const directoriesByServer = new Map<string, Set<string>>();
  for (const binding of listAllTopicBindings()) {
    const bindingServerId = serverIdOf(binding.serverId);
    if (serverId && bindingServerId !== serverId) {
      continue;
    }

    const directories = directoriesByServer.get(bindingServerId) ?? new Set<string>();
    if (binding.projectWorktree) {
      directories.add(normalizeDirectory(binding.projectWorktree));
    }
    for (const directory of eventDirectoriesByServer.get(bindingServerId) ?? []) {
      directories.add(directory);
    }
    directoriesByServer.set(bindingServerId, directories);
  }

  return directoriesByServer;
}

function collectLocalPromptsByServer(startedAt: number, serverId?: string): Map<string, LocalPrompt[]> {
  const promptsByServer = new Map<string, LocalPrompt[]>();
  for (const entry of permissionManager.listAll()) {
    const promptServerId = serverIdOf(entry.sessionRoute?.serverId);
    if (serverId && promptServerId !== serverId) {
      continue;
    }

    if ((entry.shownAt ?? 0) >= startedAt - SHOWN_RACE_MARGIN_MS) {
      continue;
    }

    if (!getTopicBindingBySessionId(promptServerId, entry.request.sessionID)) {
      continue;
    }

    const prompts = promptsByServer.get(promptServerId) ?? [];
    prompts.push({ requestID: entry.request.id, sessionID: entry.request.sessionID });
    promptsByServer.set(promptServerId, prompts);
  }

  return promptsByServer;
}

type RecoveryClient = Awaited<ReturnType<typeof getClientForServer>>["client"];

const MAX_PARENT_DEPTH = 8;

/** Find the topic of a session, walking up parentID for subagent sessions that have no own binding. */
async function resolveSessionTarget(
  client: RecoveryClient,
  serverId: string,
  sessionId: string,
): Promise<ReturnType<typeof getSessionRouteTarget>> {
  let currentId: string | undefined = sessionId;
  for (let depth = 0; currentId && depth <= MAX_PARENT_DEPTH; depth += 1) {
    const target = getSessionRouteTarget(serverId, currentId);
    if (target) {
      return target;
    }
    const lookupId: string = currentId;
    try {
      const session = await withTimeout((signal) => client.session.get({ sessionID: lookupId }, { signal }));
      currentId = session.parentID;
    } catch (error) {
      logger.debug("[PermissionRecovery] Failed to resolve parent session", { sessionId: lookupId, error });
      return null;
    }
  }
  return null;
}

async function showMissingRequests(
  api: Api,
  client: RecoveryClient,
  serverId: string,
  requests: ReadonlyArray<PendingData>,
): Promise<void> {
  for (const data of requests) {
    if (permissionManager.getRequestByIDAcrossScopes(data.id)) {
      continue;
    }
    const sessionRoute: SessionRoute = { serverId, sessionId: data.sessionID };
    const target = await resolveSessionTarget(client, serverId, data.sessionID);
    if (!target) {
      continue;
    }

    try {
      logger.info(
        `[PermissionRecovery] Showing pending permission request: requestID=${data.id}, sessionId=${data.sessionID}, serverId=${serverId}`,
      );
      await showPermissionRequest(
        api,
        target.chatId,
        fromV2PermissionRequest(data),
        target.scopeKey,
        target.threadId,
        sessionRoute,
      );
    } catch (error) {
      logger.warn("[PermissionRecovery] Failed to show pending permission request", {
        requestID: data.id,
        error,
      });
    }
  }
}

function reportServerProblem(serverId: string, message: string, details: object): void {
  if (unreachableServers.has(serverId)) {
    logger.debug(message, { serverId, ...details });
    return;
  }

  unreachableServers.add(serverId);
  logger.warn(message, { serverId, ...details });
}

async function dropStalePrompts(
  api: Api,
  prompts: ReadonlyArray<LocalPrompt>,
  sessionDirectories: ReadonlyMap<string, string>,
  queriedDirectories: ReadonlySet<string>,
  pendingIds: ReadonlySet<string>,
): Promise<void> {
  for (const prompt of prompts) {
    if (pendingIds.has(prompt.requestID)) {
      missesByRequestId.delete(prompt.requestID);
      continue;
    }

    const directory = sessionDirectories.get(prompt.sessionID);
    if (!directory || !queriedDirectories.has(directory)) {
      missesByRequestId.delete(prompt.requestID);
      continue;
    }

    const count = (missesByRequestId.get(prompt.requestID) ?? 0) + 1;
    if (count < MISS_THRESHOLD) {
      missesByRequestId.set(prompt.requestID, count);
      continue;
    }

    missesByRequestId.delete(prompt.requestID);
    await dismissPermissionRequest(api, prompt.requestID, {
      reason: "not_pending_on_server",
      remember: false,
    });
  }
}

async function recoverServer(
  api: Api,
  serverId: string,
  boundDirectories: ReadonlySet<string>,
  prompts: ReadonlyArray<LocalPrompt>,
): Promise<void> {
  let complete = true;
  const fail = (message: string, details: object): void => {
    complete = false;
    reportServerProblem(serverId, message, details);
  };

  const { client } = await withTimeout(() => getClientForServer(serverId));

  const sessionDirectories = new Map<string, string>();
  await Promise.all(
    prompts.map(async ({ sessionID }) => {
      try {
        const session = await withTimeout((signal) => client.session.get({ sessionID }, { signal }));
        sessionDirectories.set(sessionID, normalizeDirectory(session.location.directory));
      } catch (error) {
        fail("[PermissionRecovery] Failed to resolve session directory", { sessionID, error });
      }
    }),
  );

  const directories = new Set<string>(boundDirectories);
  for (const directory of sessionDirectories.values()) {
    directories.add(directory);
  }

  const pendingById = new Map<string, PendingData>();
  const queriedDirectories = new Set<string>();
  await Promise.all(
    [undefined, ...directories].map(async (directory) => {
      if (directory && goneDirectoryKeys.has(goneDirectoryKey(serverId, directory))) {
        return;
      }

      try {
        const result = await withTimeout((signal) =>
          directory
            ? client.permission.request.list({ location: { directory } }, { signal })
            : client.permission.request.list(undefined, { signal }),
        );
        for (const data of result.data) {
          pendingById.set(data.id, data);
        }
        if (directory) {
          queriedDirectories.add(directory);
        }
      } catch (error) {
        if (directory && isLocationGone(error)) {
          goneDirectoryKeys.add(goneDirectoryKey(serverId, directory));
          logger.warn("[PermissionRecovery] Session project directory no longer exists, skipping directory", {
            directory,
            serverId,
          });
          return;
        }
        fail("[PermissionRecovery] Failed to list pending permissions", { directory, error });
      }
    }),
  );

  await showMissingRequests(api, client, serverId, Array.from(pendingById.values()));

  if (!complete) {
    for (const { requestID } of prompts) {
      missesByRequestId.delete(requestID);
    }
    return;
  }

  if (unreachableServers.delete(serverId)) {
    logger.info(`[PermissionRecovery] Server reachable again: serverId=${serverId}`);
  }

  await dropStalePrompts(
    api,
    prompts,
    sessionDirectories,
    queriedDirectories,
    new Set(pendingById.keys()),
  );
}

async function runRecovery(api: Api, options: PermissionRecoveryOptions): Promise<void> {
  const startedAt = Date.now();
  const promptsByServer = collectLocalPromptsByServer(startedAt, options.serverId);

  const servers = Array.from(collectDirectoriesByServer(options.serverId));
  const results = await Promise.allSettled(
    servers.map(([serverId, directories]) =>
      recoverServer(api, serverId, directories, promptsByServer.get(serverId) ?? []),
    ),
  );

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      reportServerProblem(servers[index][0], "[PermissionRecovery] Failed to recover server", {
        error: result.reason,
      });
    }
  });

  const localIds = new Set(permissionManager.listAll().map((entry) => entry.request.id));
  for (const requestID of missesByRequestId.keys()) {
    if (!localIds.has(requestID)) {
      missesByRequestId.delete(requestID);
    }
  }
}

async function drainRuns(api: Api, options: PermissionRecoveryOptions, run: ActiveRun): Promise<void> {
  let next: PermissionRecoveryOptions | null = options;
  while (next) {
    queuedRerun = null;
    try {
      await runRecovery(api, next);
    } catch (error) {
      logger.error("[PermissionRecovery] Recovery run failed", error);
    }
    next = activeRun === run ? queuedRerun : null;
  }
}

/**
 * Re-sync Telegram permission prompts with the permissions pending on the server(s):
 * show requests of bound sessions that are missing and drop prompts that stayed absent
 * from two consecutive complete listings of the session's own directory.
 * Calls during an active run share it and schedule one more run right after. Never throws.
 */
export function recoverPendingPermissions(
  api: Api,
  options: PermissionRecoveryOptions = {},
): Promise<void> {
  if (activeRun) {
    if (Date.now() - activeRun.startedAt < STUCK_RUN_MS) {
      queuedRerun = !queuedRerun
        ? options
        : queuedRerun.serverId === options.serverId
          ? queuedRerun
          : {};
      return activeRun.promise;
    }

    logger.warn("[PermissionRecovery] Previous recovery run looks stuck, starting a new one");
  }

  const run: ActiveRun = { startedAt: Date.now(), promise: Promise.resolve() };
  activeRun = run;
  run.promise = drainRuns(api, options, run).finally(() => {
    if (activeRun === run) {
      activeRun = null;
    }
  });
  return run.promise;
}

export function startPermissionRecovery(getApi: () => Api | null): void {
  stopPermissionRecovery();

  const tick = (): void => {
    const api = getApi();
    if (api) {
      void recoverPendingPermissions(api);
    }
  };

  tick();
  intervalId = setInterval(tick, RECOVERY_INTERVAL_MS);
  intervalId.unref?.();
}

export function stopPermissionRecovery(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
