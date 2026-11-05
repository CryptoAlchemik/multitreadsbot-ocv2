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

interface PersistedStore {
  version: number;
  cooldowns: Record<string, KeyCooldownRecord>;
}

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

/**
 * Durable per-key Gemini cooldowns, keyed by opaque key IDs (never key values).
 * Writes are serialized through one queue and use temp file + fsync + rename.
 * A failed write keeps the cooldown in memory so the key stays blocked.
 */
export class KeyCooldownStore {
  private cooldowns: Map<string, KeyCooldownRecord> | undefined;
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

  private async load(): Promise<Map<string, KeyCooldownRecord>> {
    if (this.cooldowns) return this.cooldowns;
    this.cooldowns = new Map();
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, "utf8")) as Partial<PersistedStore>;
      if (parsed.version !== STORE_VERSION || typeof parsed.cooldowns !== "object" || !parsed.cooldowns) {
        logger.warn("[BookKeyCooldown] Ignoring unsupported cooldown state");
        return this.cooldowns;
      }
      for (const [keyId, record] of Object.entries(parsed.cooldowns)) {
        if (isRecord(record)) this.cooldowns.set(keyId, record);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        logger.warn("[BookKeyCooldown] Ignoring unreadable cooldown state");
      }
    }
    return this.cooldowns;
  }

  private async persist(): Promise<RecordResult> {
    const cooldowns = await this.load();
    const body: PersistedStore = {
      version: STORE_VERSION,
      cooldowns: Object.fromEntries(cooldowns),
    };
    const tmpPath = `${this.filePath}.tmp`;
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
      const handle = await fs.open(tmpPath, "w", 0o600);
      try {
        await handle.writeFile(JSON.stringify(body, null, 2), "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.filePath);
      return { durable: true };
    } catch (error) {
      logger.warn("[BookKeyCooldown] Failed to persist cooldown; key stays blocked in this process", error);
      return { durable: false };
    }
  }
}
