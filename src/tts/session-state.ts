import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sessionRouteKey, type SessionRoute } from "../session/route.js";
import { logger } from "../utils/logger.js";

const MAX_PENDING_REPLIES = 300;
const PENDING_REPLY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PERSIST_DELAY_MS = 1_000;

export interface PendingTtsReply {
  route: SessionRoute;
  chatId: number;
  threadId: number | null;
  text: string;
}

interface StoredPendingReply extends PendingTtsReply {
  createdAt: number;
}

interface PersistedState {
  alwaysSpoken: string[];
  pending: Record<string, StoredPendingReply>;
}

const alwaysSpokenSessions = new Set<string>();
const pendingReplies = new Map<string, StoredPendingReply>();

let storagePath: string | null = null;
let persistTimer: NodeJS.Timeout | null = null;

function isStoredReply(value: unknown): value is StoredPendingReply {
  if (!value || typeof value !== "object") {
    return false;
  }

  const reply = value as Partial<StoredPendingReply>;
  return (
    typeof reply.text === "string" &&
    typeof reply.chatId === "number" &&
    typeof reply.createdAt === "number" &&
    (reply.threadId === null || typeof reply.threadId === "number") &&
    typeof reply.route?.serverId === "string" &&
    typeof reply.route?.sessionId === "string"
  );
}

function prunePending(now = Date.now()): void {
  for (const [token, reply] of pendingReplies) {
    if (now - reply.createdAt > PENDING_REPLY_TTL_MS) {
      pendingReplies.delete(token);
    }
  }

  while (pendingReplies.size > MAX_PENDING_REPLIES) {
    const oldestToken = pendingReplies.keys().next().value;
    if (oldestToken === undefined) {
      break;
    }
    pendingReplies.delete(oldestToken);
  }
}

function writeStateNow(): void {
  if (!storagePath) {
    return;
  }

  const state: PersistedState = {
    alwaysSpoken: [...alwaysSpokenSessions],
    pending: Object.fromEntries(pendingReplies),
  };
  const tmpPath = `${storagePath}.tmp`;

  try {
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(state), "utf8");
    fs.renameSync(tmpPath, storagePath);
  } catch (error) {
    logger.warn("[TTS] Failed to persist voice button state", error);
  }
}

function schedulePersist(): void {
  if (!storagePath || persistTimer) {
    return;
  }

  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStateNow();
  }, PERSIST_DELAY_MS);
  persistTimer.unref();
}

/**
 * Enables on-disk persistence so voice buttons and "always voice this session" survive restarts
 * and long idle periods. Without it the state stays in memory only.
 */
export function initTtsSessionState(filePath: string): void {
  storagePath = filePath;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<PersistedState>;

    for (const key of parsed.alwaysSpoken ?? []) {
      if (typeof key === "string") {
        alwaysSpokenSessions.add(key);
      }
    }

    for (const [token, reply] of Object.entries(parsed.pending ?? {})) {
      if (isStoredReply(reply) && !pendingReplies.has(token)) {
        pendingReplies.set(token, reply);
      }
    }

    prunePending();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn("[TTS] Failed to load voice button state", error);
    }
  }
}

export function isSessionTtsEnabled(route: SessionRoute): boolean {
  return alwaysSpokenSessions.has(sessionRouteKey(route));
}

export function setSessionTtsEnabled(route: SessionRoute, enabled: boolean): void {
  const key = sessionRouteKey(route);
  if (enabled) {
    alwaysSpokenSessions.add(key);
  } else {
    alwaysSpokenSessions.delete(key);
  }
  schedulePersist();
}

export function registerPendingTtsReply(reply: PendingTtsReply): string {
  const token = randomBytes(6).toString("base64url");
  pendingReplies.set(token, { ...reply, createdAt: Date.now() });
  prunePending();
  schedulePersist();
  return token;
}

export function getPendingTtsReply(token: string): PendingTtsReply | undefined {
  return pendingReplies.get(token);
}

/** Clears the in-memory state (tests); persistence is detached so nothing touches the disk. */
export function resetTtsSessionState(): void {
  alwaysSpokenSessions.clear();
  pendingReplies.clear();
  storagePath = null;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

/** Writes pending changes immediately (used on shutdown and in tests). */
export function flushTtsSessionState(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  writeStateNow();
}

export * from "./retry-registry.js";
