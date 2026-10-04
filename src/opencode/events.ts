import type { V2Event } from "@opencode/client";
import { getClientForServer } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";

type EventCallback = (event: V2Event) => void | Promise<void>;
type EventSubscriberClient = {
  readonly event: {
    readonly subscribe: (options?: { readonly signal?: AbortSignal }) => AsyncIterable<V2Event>;
  };
};

interface ServerStreamWorker {
  readonly serverId: string;
  readonly callbacksByDirectory: Map<string, Set<EventCallback>>;
  readonly abortController: AbortController;
  loopPromise: Promise<void> | null;
}

const RECONNECT_BASE_DELAY_MS = 100;
const RECONNECT_MAX_DELAY_MS = 15_000;
const MAX_TRACKED_AGGREGATES = 1_000;
const workersByServer = new Map<string, ServerStreamWorker>();

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }

    const onAbort = () => {
      clearTimeout(timeoutId);
      resolve(false);
    };
    const timeoutId = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function eventDirectory(event: V2Event): string | undefined {
  return event.location?.directory;
}

function isDuplicate(seenSequences: Map<string, number>, event: V2Event): boolean {
  if (!("durable" in event)) {
    return false;
  }

  const { aggregateID, seq } = event.durable;
  const previousSequence = seenSequences.get(aggregateID);
  if (previousSequence !== undefined && previousSequence >= seq) {
    return true;
  }

  seenSequences.delete(aggregateID);
  seenSequences.set(aggregateID, seq);
  if (seenSequences.size > MAX_TRACKED_AGGREGATES) {
    const oldestAggregateID = seenSequences.keys().next().value;
    if (oldestAggregateID !== undefined) {
      seenSequences.delete(oldestAggregateID);
    }
  }

  return false;
}

async function dispatchEvent(worker: ServerStreamWorker, event: V2Event): Promise<void> {
  const directory = eventDirectory(event);
  const callbacks =
    event.type === "server.connected"
      ? Array.from(worker.callbacksByDirectory.values()).flatMap((entries) => Array.from(entries))
      : directory
        ? Array.from(worker.callbacksByDirectory.get(directory) ?? [])
        : [];

  for (const callback of callbacks) {
    try {
      await callback(event);
    } catch (error) {
      logger.error("[Events] Event callback failed", { serverId: worker.serverId, eventType: event.type }, error);
    }
  }
}

function reconnectDelay(attempt: number): number {
  return Math.min(RECONNECT_BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), RECONNECT_MAX_DELAY_MS);
}

export async function subscribeToEvents(
  client: EventSubscriberClient,
  onEvent: EventCallback,
  signal: AbortSignal,
): Promise<void> {
  const seenSequences = new Map<string, number>();
  let reconnectAttempt = 0;

  while (!signal.aborted) {
    try {
      for await (const event of client.event.subscribe({ signal })) {
        if (signal.aborted) {
          break;
        }
        if (!isDuplicate(seenSequences, event)) {
          await onEvent(event);
        }
        reconnectAttempt = 0;
      }
      if (signal.aborted) {
        break;
      }
    } catch (error) {
      if (signal.aborted) {
        break;
      }
      logger.warn("[Events] Global event stream failed, reconnecting", { reconnectAttempt }, error);
    }

    reconnectAttempt++;
    if (!(await waitWithAbort(reconnectDelay(reconnectAttempt), signal))) {
      break;
    }
  }
}

async function runWorkerLoop(worker: ServerStreamWorker): Promise<void> {
  const client = (await getClientForServer(worker.serverId)).client;
  await subscribeToEvents(
    client,
    async (event) => {
      await dispatchEvent(worker, event);
    },
    worker.abortController.signal,
  );
}

function getOrCreateWorker(serverId: string, signal?: AbortController): ServerStreamWorker {
  const existing = workersByServer.get(serverId);
  if (existing) {
    return existing;
  }

  const worker: ServerStreamWorker = {
    serverId,
    callbacksByDirectory: new Map(),
    abortController: signal ?? new AbortController(),
    loopPromise: null,
  };
  workersByServer.set(serverId, worker);
  return worker;
}

function startWorker(worker: ServerStreamWorker): void {
  if (worker.loopPromise) {
    return;
  }

  worker.loopPromise = runWorkerLoop(worker)
    .catch((error) => {
      logger.error("[Events] Global stream worker stopped unexpectedly", { serverId: worker.serverId }, error);
    })
    .finally(() => {
      worker.loopPromise = null;
      if (worker.callbacksByDirectory.size === 0 || worker.abortController.signal.aborted) {
        workersByServer.delete(worker.serverId);
      }
    });
}

export async function subscribeToServerEvents(
  serverId: string,
  directory: string,
  callback: EventCallback,
): Promise<void> {
  const worker = getOrCreateWorker(serverId);
  const callbacks = worker.callbacksByDirectory.get(directory) ?? new Set<EventCallback>();
  callbacks.add(callback);
  worker.callbacksByDirectory.set(directory, callbacks);
  startWorker(worker);
}

export function unsubscribeFromServerEvents(serverId: string, directory: string, callback: EventCallback): void {
  const worker = workersByServer.get(serverId);
  const callbacks = worker?.callbacksByDirectory.get(directory);
  if (!worker || !callbacks) {
    return;
  }

  callbacks.delete(callback);
  if (callbacks.size === 0) {
    worker.callbacksByDirectory.delete(directory);
  }
  if (worker.callbacksByDirectory.size === 0) {
    worker.abortController.abort();
    workersByServer.delete(serverId);
  }
}

export function stopEventListening(serverId?: string): void {
  if (serverId) {
    const worker = workersByServer.get(serverId);
    worker?.abortController.abort();
    workersByServer.delete(serverId);
    return;
  }

  for (const worker of workersByServer.values()) {
    worker.abortController.abort();
  }
  workersByServer.clear();
}

export const unsubscribeFromEvents = (directory: string, callback: EventCallback): void => {
  unsubscribeFromServerEvents("default", directory, callback);
};
