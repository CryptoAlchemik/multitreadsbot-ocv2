import fs from "node:fs/promises";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";

export const TOPIC_LEDGER_VERSION = 1;

export const TOPIC_LEDGER_EVENT = {
  CREATED: "created",
  BOUND: "bound",
  REBOUND: "rebound",
  UNBOUND: "unbound",
  MIGRATED: "migrated",
  RESTORED: "restored",
  /** Seen in a backup file only. Never restorable: not a binding event. */
  HISTORICAL: "historical",
} as const;

export type TopicLedgerEvent = (typeof TOPIC_LEDGER_EVENT)[keyof typeof TOPIC_LEDGER_EVENT];

export interface TopicLedgerEntryInput {
  event: TopicLedgerEvent;
  chatId: number;
  threadId: number;
  serverId?: string;
  sessionId?: string;
  projectId?: string;
  projectWorktree?: string;
  source: string;
  botVersion?: string;
  reason?: string;
  movedToChatId?: number;
  movedToThreadId?: number;
}

export interface TopicLedgerEntry extends TopicLedgerEntryInput {
  v: typeof TOPIC_LEDGER_VERSION;
  ts: number;
}

const lastEventByKey = new Map<string, TopicLedgerEntry>();
const pendingWrites = new Set<Promise<void>>();
// Appends run one after another, so file order equals the order of recordTopicLedgerEvent calls.
let writeChain: Promise<void> = Promise.resolve();
const NEWLINE_BYTE = 0x0a;

/** Replaces the in-memory view of the last event per topic. Called once at startup. */
export function loadTopicLedgerSnapshot(entries: readonly TopicLedgerEntry[]): void {
  lastEventByKey.clear();
  for (const entry of entries) {
    lastEventByKey.set(createTopicLedgerKey(entry.chatId, entry.threadId), entry);
  }
}

export function getTopicLedgerLastEvent(chatId: number, threadId: number): TopicLedgerEntry | undefined {
  return lastEventByKey.get(createTopicLedgerKey(chatId, threadId));
}

/**
 * Updates the in-memory view synchronously and appends to the file in the background.
 * Never throws: a failed append is logged, the bot keeps running.
 */
export function recordTopicLedgerEvent(input: TopicLedgerEntryInput): void {
  if (input.event === TOPIC_LEDGER_EVENT.UNBOUND && !input.reason) {
    logger.error("[TopicLedger] Refusing unbound event without reason", input);
    return;
  }
  const entry: TopicLedgerEntry = { v: TOPIC_LEDGER_VERSION, ts: Date.now(), ...input };
  lastEventByKey.set(createTopicLedgerKey(input.chatId, input.threadId), entry);
  const write = writeChain
    .then(() => appendTopicLedgerEntry(input))
    .catch((error: unknown) => {
      logger.error("[TopicLedger] Failed to append event", error);
    });
  writeChain = write;
  pendingWrites.add(write);
  void write.finally(() => pendingWrites.delete(write));
}

/** Waits for background appends started by recordTopicLedgerEvent. Never rejects. */
export async function flushTopicLedgerWrites(): Promise<void> {
  await Promise.allSettled([...pendingWrites]);
}

export function getTopicLedgerFilePath(): string {
  return path.join(path.dirname(getRuntimePaths().settingsFilePath), "topic-ledger.jsonl");
}

export function createTopicLedgerKey(chatId: number, threadId: number): string {
  return `${chatId}:${threadId}`;
}

/**
 * Appends one event with fsync. An `unbound` event must carry a reason.
 * Callers that must not fail (the bot) catch the error and log it.
 */
export async function appendTopicLedgerEntry(
  input: TopicLedgerEntryInput,
  filePath: string = getTopicLedgerFilePath(),
): Promise<void> {
  if (input.event === TOPIC_LEDGER_EVENT.UNBOUND && !input.reason) {
    throw new Error("topic ledger unbound entry requires a reason");
  }

  const entry: TopicLedgerEntry = { v: TOPIC_LEDGER_VERSION, ts: Date.now(), ...input };
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const created = !(await fs.stat(filePath).then(() => true, () => false));
  const handle = await fs.open(filePath, "a+");
  try {
    // A crash mid-write can leave a last line without "\n". Terminate it first so the
    // new record does not get glued to the torn tail and both are lost.
    const { size } = await handle.stat();
    const prefix = await needsLineTerminator(handle, size) ? "\n" : "";
    await handle.appendFile(`${prefix}${JSON.stringify(entry)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (created) {
    await syncDirectory(path.dirname(filePath));
  }
}

async function syncDirectory(directory: string): Promise<void> {
  const handle = await fs.open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function needsLineTerminator(handle: fs.FileHandle, size: number): Promise<boolean> {
  if (size === 0) {
    return false;
  }
  const lastByte = Buffer.alloc(1);
  await handle.read(lastByte, 0, 1, size - 1);
  return lastByte[0] !== NEWLINE_BYTE;
}

function isTopicLedgerEntry(value: unknown): value is TopicLedgerEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.v === TOPIC_LEDGER_VERSION &&
    typeof candidate.ts === "number" &&
    typeof candidate.event === "string" &&
    typeof candidate.chatId === "number" &&
    typeof candidate.threadId === "number"
  );
}

/** Reads all valid entries in file order. Corrupt lines are skipped with a WARN naming the line. */
export async function readTopicLedgerEntries(
  filePath: string = getTopicLedgerFilePath(),
): Promise<TopicLedgerEntry[]> {
  let content: string;
  try {
    content = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const entries: TopicLedgerEntry[] = [];
  let skipped = 0;
  content.split("\n").forEach((line, index) => {
    if (line.trim() === "") {
      return;
    }
    try {
      const parsed: unknown = JSON.parse(line);
      if (isTopicLedgerEntry(parsed)) {
        entries.push(parsed);
        return;
      }
      skipped += 1;
      logger.warn(`[TopicLedger] Skipping invalid entry at line ${index + 1}`);
    } catch {
      skipped += 1;
      logger.warn(`[TopicLedger] Skipping corrupt JSON at line ${index + 1}`);
    }
  });
  if (skipped > 0) {
    logger.warn(`[TopicLedger] skipped ${skipped} unreadable line(s) in ${filePath}`);
  }
  return entries;
}
