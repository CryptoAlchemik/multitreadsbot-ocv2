import { AsyncLocalStorage } from "node:async_hooks";

export interface SttQueueStatus {
  readonly state: "queued" | "running";
  readonly position: number;
  readonly total: number;
}

export type SttQueueObserver = (status: SttQueueStatus) => void;

const storage = new AsyncLocalStorage<SttQueueObserver>();

/** Runs `fn`; every STT request made inside it reports the shared whisper queue position to `observer`. */
export function withSttQueueObserver<T>(observer: SttQueueObserver, fn: () => Promise<T>): Promise<T> {
  return storage.run(observer, fn);
}

export function getSttQueueObserver(): SttQueueObserver | undefined {
  return storage.getStore();
}
