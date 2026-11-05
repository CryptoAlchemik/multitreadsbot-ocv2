import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { CooldownSource } from "./key-cooldown-time.js";
import { logger } from "../utils/logger.js";

const STORE_VERSION = 1;
const SOURCES: ReadonlySet<string> = new Set<CooldownSource>(["retry-after", "provider-hint", "estimated"]);

export interface KeyCooldownRecord {
  /** ISO timestamp; the key is eligible again at exactly this instant. */
  readonly cooldownUntil: string;
  readonly source: CooldownSource;
}

export interface KeyAvailability {
  readonly available: boolean;
  readonly record?: KeyCooldownRecord;
}

export interface RecordResult {
  /** False when the cooldown could not be written to disk; it still blocks in this process. */
  readonly durable: boolean;
}

export type KeyCooldownStoreFailure = "corrupt" | "unreadable" | "locked";

/**
 * Thrown when the store cannot be trusted. Callers must treat every key as
 * unavailable: `corrupt` and `unreadable` persist until restart, `locked` means
 * another live process owns the file (nothing is written).
 */
export class KeyCooldownStoreError extends Error {
  constructor(readonly reason: KeyCooldownStoreFailure) {
    super("Gemini key cooldown store is unavailable");
    this.name = "KeyCooldownStoreError";
  }
}

interface PersistedStore {
  version: number;
  cooldowns: Record<string, KeyCooldownRecord>;
}

type Cooldowns = Map<string, KeyCooldownRecord>;

function isRecord(value: unknown): value is KeyCooldownRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.cooldownUntil === "string" &&
    Number.isFinite(Date.parse(candidate.cooldownUntil)) &&
    typeof candidate.source === "string" &&
    SOURCES.has(candidate.source)
  );
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function readLockPid(lockPath: string): Promise<number | undefined> {
  const pid = Number(await fs.readFile(lockPath, "utf8").catch(() => ""));
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

/**
 * Durable per-key Gemini cooldowns, keyed by opaque key IDs (never key values).
 * The file is loaded once through a shared promise. Corrupt or unreadable state
 * fails closed and is never overwritten. Writes take a pid lockfile (single
 * writer), use a unique temp file, and fsync the file and its directory.
 */
export class KeyCooldownStore {
  private loading: Promise<Cooldowns> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async getAvailability(keyId: string, now: number): Promise<KeyAvailability> {
    const cooldowns = await this.load();
    const record = cooldowns.get(keyId);
    if (!record || now >= Date.parse(record.cooldownUntil)) {
      return { available: true };
    }
    return { available: false, record };
  }

  async recordCooldown(keyId: string, record: KeyCooldownRecord): Promise<RecordResult> {
    const cooldowns = await this.load();
    cooldowns.set(keyId, record);
    const write = this.queue.then(() => this.persist());
    this.queue = write.catch(() => undefined);
    return write;
  }

  private load(): Promise<Cooldowns> {
    this.loading ??= this.readState();
    return this.loading;
  }

  private async readState(): Promise<Cooldowns> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      // A path under a regular file (ENOTDIR) cannot hold state, so it is treated as absent.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return new Map();
      logger.warn("[BookKeyCooldown] Cooldown state is unreadable; keys stay unavailable until restart");
      throw new KeyCooldownStoreError("unreadable");
    }
    const parsed: unknown = parseJson(raw);
    if (!isPersistedStore(parsed)) {
      logger.warn("[BookKeyCooldown] Cooldown state is corrupt; keys stay unavailable until restart");
      throw new KeyCooldownStoreError("corrupt");
    }
    const cooldowns: Cooldowns = new Map();
    for (const [keyId, record] of Object.entries(parsed.cooldowns)) {
      if (!isRecord(record)) {
        logger.warn("[BookKeyCooldown] Cooldown state has corrupt records; keys stay unavailable until restart");
        throw new KeyCooldownStoreError("corrupt");
      }
      cooldowns.set(keyId, record);
    }
    return cooldowns;
  }

  private async persist(): Promise<RecordResult> {
    const cooldowns = await this.load();
    const now = Date.now();
    for (const [keyId, record] of cooldowns) {
      if (now >= Date.parse(record.cooldownUntil)) cooldowns.delete(keyId);
    }
    const body: PersistedStore = { version: STORE_VERSION, cooldowns: Object.fromEntries(cooldowns) };
    let release: (() => Promise<void>) | undefined;
    try {
      release = await this.acquireLock();
      await this.writeAtomically(JSON.stringify(body, null, 2));
      return { durable: true };
    } catch (error) {
      if (error instanceof KeyCooldownStoreError) throw error;
      logger.warn("[BookKeyCooldown] Failed to persist cooldown; key stays blocked in this process", error);
      return { durable: false };
    } finally {
      await release?.();
    }
  }

  private async acquireLock(): Promise<() => Promise<void>> {
    const lockPath = `${this.filePath}.lock`;
    await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await fs.open(lockPath, "wx", 0o600);
        try {
          await handle.writeFile(String(process.pid), "utf8");
        } finally {
          await handle.close();
        }
        return () => fs.rm(lockPath, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const holder = await readLockPid(lockPath);
        if (holder !== undefined && isProcessAlive(holder)) {
          throw new KeyCooldownStoreError("locked");
        }
        await fs.rm(lockPath, { force: true });
      }
    }
    throw new KeyCooldownStoreError("locked");
  }

  private async writeAtomically(content: string): Promise<void> {
    const tmpPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const handle = await fs.open(tmpPath, "wx", 0o600);
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.filePath);
    } catch (error) {
      await fs.rm(tmpPath, { force: true });
      throw error;
    }
    const dir = await fs.open(path.dirname(this.filePath), "r");
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isPersistedStore(value: unknown): value is PersistedStore {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<PersistedStore>;
  return (
    candidate.version === STORE_VERSION &&
    typeof candidate.cooldowns === "object" &&
    candidate.cooldowns !== null &&
    !Array.isArray(candidate.cooldowns)
  );
}
