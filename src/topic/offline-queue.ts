import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { writeFileAtomically } from "../settings/atomic-write.js";
import { logger } from "../utils/logger.js";

// L-24: max UTF-8 bytes of one queued text (Telegram 4096 chars x 4 bytes). pending-user.
export const OFFLINE_QUEUE_MAX_TEXT_BYTES = 16384;
// L-25: max queued entries per thread. pending-user.
export const OFFLINE_QUEUE_MAX_PER_THREAD = 10;
// L-26: max queued entries overall. pending-user.
export const OFFLINE_QUEUE_MAX_TOTAL = 100;
// L-27: entry TTL. pending-user.
export const OFFLINE_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;

export const OFFLINE_QUEUE_FILE_NAME = "offline-prompt-queue.json";
const FILE_VERSION = 1;

export type OfflineQueueStatus = "queued" | "asking" | "sending";

export interface OfflineQueueInput {
  chatId: number;
  threadId: number;
  messageId: number;
  userId?: number;
  serverId: string;
  text: string;
}

export interface OfflineQueueEntry extends OfflineQueueInput {
  id: string;
  ts: number;
  status: OfflineQueueStatus;
  askId?: string;
  askMessageId?: number;
  alerted: boolean;
}

export type EnqueueResult =
  | { status: "queued" | "duplicate"; entry: OfflineQueueEntry }
  | { status: "too_long" | "thread_full" | "queue_full" | "persist_failed" };

interface QueueFile {
  v: number;
  entries: OfflineQueueEntry[];
  generalAlerts: Record<string, number>;
}

export function offlineQueueEntryId(chatId: number, threadId: number, messageId: number): string {
  return `${chatId}:${threadId}:${messageId}`;
}

function isEntry(value: unknown): value is OfflineQueueEntry {
  if (!value || typeof value !== "object") {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    Number.isInteger(entry.chatId) &&
    Number.isInteger(entry.threadId) &&
    Number.isInteger(entry.messageId) &&
    typeof entry.serverId === "string" &&
    typeof entry.text === "string" &&
    typeof entry.ts === "number"
  );
}

/**
 * Persistent queue of thread prompts that could not reach OpenCode.
 * State changes are synchronous in memory; persistence is serialized through one promise chain.
 */
export class OfflinePromptQueue {
  private entries: OfflineQueueEntry[] = [];
  private generalAlerts: Record<string, number> = {};
  private writeChain: Promise<void> = Promise.resolve();
  private readonly now: () => number;

  constructor(
    readonly filePath: string,
    options: { now?: () => number } = {},
  ) {
    this.now = options.now ?? (() => Date.now());
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        logger.warn("[OfflineQueue] Cannot read queue file; starting empty", error);
      }
      return;
    }

    let parsed: Partial<QueueFile>;
    try {
      parsed = JSON.parse(raw) as Partial<QueueFile>;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.entries)) {
        throw new Error("unexpected shape");
      }
    } catch (error) {
      const corruptPath = `${this.filePath}.corrupt-${this.now()}`;
      logger.warn(`[OfflineQueue] Queue file is corrupt; moved to ${corruptPath}`, error);
      await fs.rename(this.filePath, corruptPath).catch((renameError: unknown) => {
        logger.warn("[OfflineQueue] Failed to move the corrupt queue file", renameError);
      });
      return;
    }

    const seen = new Set<string>();
    for (const value of parsed.entries ?? []) {
      if (!isEntry(value) || seen.has(value.id)) {
        logger.warn("[OfflineQueue] Skipping a malformed queue entry");
        continue;
      }
      seen.add(value.id);
      // A restart loses the in-flight question or send: put the entry back for a new question.
      this.entries.push({
        ...value,
        status: "queued",
        askId: undefined,
        askMessageId: undefined,
        alerted: value.alerted === true,
      });
    }
    const alerts = parsed.generalAlerts;
    if (alerts && typeof alerts === "object") {
      for (const [serverId, ts] of Object.entries(alerts)) {
        if (typeof ts === "number") {
          this.generalAlerts[serverId] = ts;
        }
      }
    }
    this.entries.sort((a, b) => a.ts - b.ts);
  }

  /** Resolves `queued` only after the entry is on disk; a failed write rolls the entry back. */
  async enqueue(input: OfflineQueueInput): Promise<EnqueueResult> {
    const id = offlineQueueEntryId(input.chatId, input.threadId, input.messageId);
    const existing = this.entries.find((entry) => entry.id === id);
    if (existing) {
      return { status: "duplicate", entry: existing };
    }
    if (Buffer.byteLength(input.text, "utf8") > OFFLINE_QUEUE_MAX_TEXT_BYTES) {
      return { status: "too_long" };
    }
    const inThread = this.entries.filter(
      (entry) => entry.chatId === input.chatId && entry.threadId === input.threadId,
    ).length;
    if (inThread >= OFFLINE_QUEUE_MAX_PER_THREAD) {
      return { status: "thread_full" };
    }
    if (this.entries.length >= OFFLINE_QUEUE_MAX_TOTAL) {
      return { status: "queue_full" };
    }
    const entry: OfflineQueueEntry = { ...input, id, ts: this.now(), status: "queued", alerted: false };
    this.entries.push(entry);
    try {
      await this.persist();
    } catch (error) {
      this.entries = this.entries.filter((item) => item.id !== id);
      logger.error("[OfflineQueue] Failed to persist a new prompt; not acknowledged", error);
      return { status: "persist_failed" };
    }
    return { status: "queued", entry };
  }

  list(): readonly OfflineQueueEntry[] {
    return this.entries;
  }

  forThread(chatId: number, threadId: number): OfflineQueueEntry[] {
    return this.entries.filter((entry) => entry.chatId === chatId && entry.threadId === threadId);
  }

  hasPending(serverId: string): boolean {
    return this.entries.some((entry) => entry.serverId === serverId);
  }

  /** Marks every queued entry of the thread as asked under one new askId. */
  beginAsk(chatId: number, threadId: number): { askId: string; entries: OfflineQueueEntry[] } | null {
    const entries = this.entries.filter(
      (entry) => entry.chatId === chatId && entry.threadId === threadId && entry.status === "queued",
    );
    if (entries.length === 0) {
      return null;
    }
    const askId = randomBytes(6).toString("hex");
    for (const entry of entries) {
      entry.status = "asking";
      entry.askId = askId;
    }
    this.persistBestEffort();
    return { askId, entries };
  }

  setAskMessageId(askId: string, messageId: number): void {
    for (const entry of this.entries) {
      if (entry.askId === askId) {
        entry.askMessageId = messageId;
      }
    }
    this.persistBestEffort();
  }

  entriesForAsk(askId: string): OfflineQueueEntry[] {
    if (!askId) {
      return [];
    }
    return this.entries.filter((entry) => entry.askId === askId);
  }

  /** Synchronous single-use claim: asking -> sending. A second claim returns null. */
  claimAsk(askId: string): OfflineQueueEntry[] | null {
    const entries = this.entriesForAsk(askId).filter((entry) => entry.status === "asking");
    if (entries.length === 0) {
      return null;
    }
    for (const entry of entries) {
      entry.status = "sending";
    }
    this.persistBestEffort();
    return entries;
  }

  /** Puts entries back to queued (e.g. OpenCode went down again during the resend). */
  requeue(ids: readonly string[]): void {
    const set = new Set(ids);
    for (const entry of this.entries) {
      if (set.has(entry.id)) {
        entry.status = "queued";
        entry.askId = undefined;
        entry.askMessageId = undefined;
        entry.alerted = false;
      }
    }
    this.persistBestEffort();
  }

  markAlerted(ids: readonly string[]): void {
    const set = new Set(ids);
    for (const entry of this.entries) {
      if (set.has(entry.id)) {
        entry.alerted = true;
      }
    }
    this.persistBestEffort();
  }

  remove(ids: readonly string[]): void {
    const set = new Set(ids);
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !set.has(entry.id));
    if (this.entries.length !== before) {
      this.persistBestEffort();
    }
  }

  takeExpired(serverId: string): OfflineQueueEntry[] {
    const cutoff = this.now() - OFFLINE_QUEUE_TTL_MS;
    const expired = this.entries.filter((entry) => entry.serverId === serverId && entry.ts < cutoff);
    this.remove(expired.map((entry) => entry.id));
    return expired;
  }

  isGeneralAlerted(serverId: string): boolean {
    return this.generalAlerts[serverId] !== undefined;
  }

  markGeneralAlerted(serverId: string): void {
    this.generalAlerts[serverId] = this.now();
    this.persistBestEffort();
  }

  clearGeneralAlert(serverId: string): void {
    if (this.generalAlerts[serverId] !== undefined) {
      delete this.generalAlerts[serverId];
      this.persistBestEffort();
    }
  }

  /** Resolves after every write scheduled so far has finished. */
  async flush(): Promise<void> {
    await this.writeChain;
  }

  /** Serialized write; rejects when the file was not written. */
  private persist(): Promise<void> {
    const write = this.writeChain.then(async () => {
      const content: QueueFile = { v: FILE_VERSION, entries: this.entries, generalAlerts: this.generalAlerts };
      await writeFileAtomically(this.filePath, `${JSON.stringify(content, null, 2)}\n`);
    });
    this.writeChain = write.catch(() => undefined);
    return write;
  }

  /** Best-effort persist for state changes whose caller has already acted on them. */
  private persistBestEffort(): void {
    this.persist().catch((error: unknown) => logger.error("[OfflineQueue] Failed to persist the queue", error));
  }
}
