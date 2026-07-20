import { Event } from "@opencode-ai/sdk/v2";
import { getClientForServer } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";

type EventCallback = (event: Event) => void | Promise<void>;

interface DirectoryStreamWorker {
  serverId: string;
  directory: string;
  key: string;
  callbacks: Set<EventCallback>;
  abortController: AbortController;
  loopPromise: Promise<void> | null;
}

const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 15000;
const FATAL_NO_STREAM_ERROR = "No stream returned from event subscription";

const workersByDirectory = new Map<string, DirectoryStreamWorker>();

function createWorkerKey(serverId: string, directory: string): string {
  return `${serverId}:${directory}`;
}

function getReconnectDelayMs(attempt: number): number {
  const exponentialDelay = RECONNECT_BASE_DELAY_MS * Math.pow(2, Math.max(0, attempt - 1));
  return Math.min(exponentialDelay, RECONNECT_MAX_DELAY_MS);
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }

    const onAbort = () => {
      clearTimeout(timeoutId);
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    };

    const timeoutId = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function getOrCreateWorker(serverId: string, directory: string): DirectoryStreamWorker {
  const key = createWorkerKey(serverId, directory);
  const existingWorker = workersByDirectory.get(key);
  if (existingWorker) {
    return existingWorker;
  }

  const nextWorker: DirectoryStreamWorker = {
    serverId,
    directory,
    key,
    callbacks: new Set<EventCallback>(),
    abortController: new AbortController(),
    loopPromise: null,
  };

  workersByDirectory.set(key, nextWorker);
  return nextWorker;
}

async function dispatchEvent(worker: DirectoryStreamWorker, event: Event): Promise<void> {
  const callbacks = Array.from(worker.callbacks);
  for (const callback of callbacks) {
    try {
      await callback(event);
    } catch (error) {
      logger.error(
        "[Events] Event callback failed",
        { serverId: worker.serverId, directory: worker.directory, eventType: event.type },
        error,
      );
    }
  }
}

async function runWorkerLoop(worker: DirectoryStreamWorker): Promise<void> {
  let reconnectAttempt = 0;
  const { directory, abortController } = worker;

  while (!abortController.signal.aborted && worker.callbacks.size > 0) {
    try {
      const { client } = await getClientForServer(worker.serverId);
      const result = await client.event.subscribe(
        { directory },
        { signal: abortController.signal },
      );

      if (!result.stream) {
        throw new Error(FATAL_NO_STREAM_ERROR);
      }

      reconnectAttempt = 0;

      for await (const event of result.stream) {
        if (abortController.signal.aborted || worker.callbacks.size === 0) {
          break;
        }

        await new Promise<void>((resolve) => setImmediate(resolve));
        await dispatchEvent(worker, event);
      }

      if (abortController.signal.aborted || worker.callbacks.size === 0) {
        break;
      }

      reconnectAttempt++;
      const reconnectDelay = getReconnectDelayMs(reconnectAttempt);
      logger.warn(`[Events] Stream ended, reconnecting`, {
        directory,
        reconnectAttempt,
        reconnectDelay,
      });

      const shouldContinue = await waitWithAbort(reconnectDelay, abortController.signal);
      if (!shouldContinue) {
        break;
      }
    } catch (error) {
      if (abortController.signal.aborted || worker.callbacks.size === 0) {
        break;
      }

      if (error instanceof Error && error.message === FATAL_NO_STREAM_ERROR) {
        logger.error("[Events] Fatal event stream error", { directory }, error);
        break;
      }

      reconnectAttempt++;
      const reconnectDelay = getReconnectDelayMs(reconnectAttempt);
      logger.error(
        `[Events] Stream failed, reconnecting`,
        { directory, reconnectAttempt, reconnectDelay },
        error,
      );

      const shouldContinue = await waitWithAbort(reconnectDelay, abortController.signal);
      if (!shouldContinue) {
        break;
      }
    }
  }
}

function ensureWorkerStarted(worker: DirectoryStreamWorker): void {
  if (worker.loopPromise) {
    return;
  }

  worker.loopPromise = runWorkerLoop(worker)
    .catch((error) => {
      logger.error(
        "[Events] Worker loop failed unexpectedly",
        { serverId: worker.serverId, directory: worker.directory },
        error,
      );
    })
    .finally(() => {
      worker.loopPromise = null;
      if (worker.callbacks.size === 0 || worker.abortController.signal.aborted) {
        workersByDirectory.delete(worker.key);
      }
    });
}

export async function subscribeToEvents(directory: string, callback: EventCallback): Promise<void> {
  await subscribeToServerEvents("default", directory, callback);
}

export async function subscribeToServerEvents(
  serverId: string,
  directory: string,
  callback: EventCallback,
): Promise<void> {
  const worker = getOrCreateWorker(serverId, directory);
  worker.callbacks.add(callback);
  ensureWorkerStarted(worker);
}

export function unsubscribeFromEvents(directory: string, callback: EventCallback): void {
  unsubscribeFromServerEvents("default", directory, callback);
}

export function unsubscribeFromServerEvents(
  serverId: string,
  directory: string,
  callback: EventCallback,
): void {
  const key = createWorkerKey(serverId, directory);
  const worker = workersByDirectory.get(key);
  if (!worker) {
    return;
  }

  worker.callbacks.delete(callback);
  if (worker.callbacks.size > 0) {
    return;
  }

  worker.abortController.abort();
  workersByDirectory.delete(key);
}

export function stopEventListening(directory?: string): void {
  if (directory) {
    const worker = workersByDirectory.get(createWorkerKey("default", directory));
    if (!worker) {
      return;
    }

    worker.abortController.abort();
    workersByDirectory.delete(worker.key);
    logger.info("[Events] Stopped event listener", { directory });
    return;
  }

  for (const [workerDirectory, worker] of workersByDirectory.entries()) {
    worker.abortController.abort();
    workersByDirectory.delete(workerDirectory);
  }

  logger.info("[Events] Stopped all event listeners");
}

export function stopServerEventListening(serverId: string, directory: string): void {
  const key = createWorkerKey(serverId, directory);
  const worker = workersByDirectory.get(key);
  if (!worker) {
    return;
  }

  worker.abortController.abort();
  workersByDirectory.delete(key);
  logger.info("[Events] Stopped event listener", { serverId, directory });
}
