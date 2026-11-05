import { randomBytes } from "node:crypto";
import type { SessionRoute } from "../session/route.js";

export const MAX_RETRY_OPERATION_TEXT_BYTES = 16 * 1024; // 16 KiB
export const MAX_RETRY_AGGREGATE_TEXT_BYTES = 1024 * 1024; // 1 MiB
export const MAX_RETRY_OPERATIONS = 100;
export const RETRY_OPERATION_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface RetryOperationParams {
  actorId: number;
  chatId: number;
  threadId: number | null;
  readonly sourceMessageId: number;
  sessionRoute: SessionRoute;
  text: string;
  nextChunkIndex: number;
}

export type RetryOperationState = "pending" | "claimed" | "consumed";

export interface RetryOperationRecord {
  readonly token: string;
  readonly actorId: number;
  readonly chatId: number;
  readonly threadId: number | null;
  readonly sourceMessageId: number;
  readonly sessionRoute: SessionRoute;
  readonly text: string;
  readonly textBytes: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  nextChunkIndex: number;
  state: RetryOperationState;
}

const operations = new Map<string, RetryOperationRecord>();
let aggregateBytes = 0;

function pruneExpired(now: number): void {
  for (const [token, record] of operations.entries()) {
    if (now >= record.expiresAt) {
      operations.delete(token);
      aggregateBytes = Math.max(0, aggregateBytes - record.textBytes);
    }
  }
}

export function registerRetryOperation(
  params: RetryOperationParams,
  now = Date.now(),
): string | null {
  pruneExpired(now);

  const textBytes = Buffer.byteLength(params.text, "utf8");
  if (textBytes > MAX_RETRY_OPERATION_TEXT_BYTES) {
    return null;
  }
  if (aggregateBytes + textBytes > MAX_RETRY_AGGREGATE_TEXT_BYTES) {
    return null;
  }
  if (operations.size >= MAX_RETRY_OPERATIONS) {
    return null;
  }

  const token = randomBytes(9).toString("base64url");
  const record: RetryOperationRecord = {
    token,
    actorId: params.actorId,
    chatId: params.chatId,
    threadId: params.threadId,
    sourceMessageId: params.sourceMessageId,
    sessionRoute: { ...params.sessionRoute },
    text: params.text,
    textBytes,
    nextChunkIndex: params.nextChunkIndex,
    createdAt: now,
    expiresAt: now + RETRY_OPERATION_TTL_MS,
    state: "pending",
  };

  operations.set(token, record);
  aggregateBytes += textBytes;
  return token;
}

export function getRetryOperation(
  token: string,
  now = Date.now(),
): RetryOperationRecord | undefined {
  pruneExpired(now);
  const record = operations.get(token);
  if (!record) return undefined;
  if (now >= record.expiresAt) {
    operations.delete(token);
    aggregateBytes = Math.max(0, aggregateBytes - record.textBytes);
    return undefined;
  }
  return record;
}

/**
 * Atomically claims the operation for synthesis before any await.
 * Returns null if the operation is absent, expired, or already claimed.
 */
export function claimRetryOperation(
  token: string,
  now = Date.now(),
): RetryOperationRecord | null {
  const record = getRetryOperation(token, now);
  if (!record || record.state !== "pending") {
    return null;
  }
  record.state = "claimed";
  return record;
}

export function releaseRetryOperation(
  token: string,
  nextChunkIndex: number,
  now = Date.now(),
): void {
  const record = getRetryOperation(token, now);
  if (record && record.state === "claimed") {
    record.state = "pending";
    record.nextChunkIndex = nextChunkIndex;
  }
}

export function renewRetryOperation(
  token: string,
  sourceMessageId: number,
  nextChunkIndex: number,
  now = Date.now(),
): boolean {
  const record = getRetryOperation(token, now);
  if (!record || record.state !== "claimed") {
    return false;
  }
  record.sourceMessageId = sourceMessageId;
  record.nextChunkIndex = nextChunkIndex;
  record.state = "pending";
  return true;
}

export function consumeRetryOperation(token: string): void {
  const record = operations.get(token);
  if (record) {
    operations.delete(token);
    aggregateBytes = Math.max(0, aggregateBytes - record.textBytes);
  }
}

export function invalidateRetryOperation(token: string): void {
  consumeRetryOperation(token);
}

export function resetRetryRegistryForTests(): void {
  operations.clear();
  aggregateBytes = 0;
}
