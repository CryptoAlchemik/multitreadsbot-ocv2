import path from "node:path";
import { config } from "../config.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { TtsProviderError } from "../tts/client.js";
import { logger } from "../utils/logger.js";
import { KeyCooldownStore, type RecordResult } from "./key-cooldown-store.js";
import { loadGeminiKeyCatalog, type GeminiKeyCatalog, type GeminiKeyEntry } from "./key-pool.js";
import { loadOrCreateKeyIdSecret } from "./key-id-secret.js";
import { parseGeminiCooldown, type CooldownDecision } from "./key-cooldown-time.js";

/** Shared cooldown file, next to book-state.json; `/tts` can reuse the same store. */
export const KEY_COOLDOWN_FILE_NAME = "book-key-cooldowns.json";

let sharedStore: KeyCooldownStore | undefined;
let sharedIdSecret: Promise<string> | undefined;

export function keyStore(): KeyCooldownStore {
  sharedStore ??= new KeyCooldownStore(path.join(getRuntimePaths().appHome, KEY_COOLDOWN_FILE_NAME));
  return sharedStore;
}

export class BookGeminiKeyUnavailableError extends Error {
  constructor(readonly keyId: string) {
    super("Selected Gemini key is not available in the key pool");
    this.name = "BookGeminiKeyUnavailableError";
  }
}

export class BookGeminiKeyCoolingError extends Error {
  constructor(
    readonly keyId: string,
    readonly cooldown: CooldownDecision,
    readonly durable: boolean,
  ) {
    super("Selected Gemini key is cooling down");
    this.name = "BookGeminiKeyCoolingError";
  }
}

export interface BookKeyLease {
  readonly keyId: string;
  readonly apiKey: string;
}

/**
 * Resolves the key a book has selected. `undefined` means the book uses the
 * primary key. A selected key that is absent from the pool, or still cooling,
 * fails before any HTTP request; the gate never switches keys silently.
 */
/** Clears the cached secret and store so tests can point the app home elsewhere. */
export function resetKeyGateStateForTests(): void {
  sharedIdSecret = undefined;
  sharedStore = undefined;
}

export async function loadCatalogForConfig(): Promise<GeminiKeyCatalog> {
  sharedIdSecret ??= loadOrCreateKeyIdSecret(getRuntimePaths().appHome);
  return loadGeminiKeyCatalog({
    keysDir: config.tts.geminiKeysDir,
    primaryKey: config.tts.geminiApiKey,
    idSecret: await sharedIdSecret,
  });
}

export async function resolveBookKeyLease(
  selectedKeyId: string | undefined,
  store: KeyCooldownStore,
  now: number,
): Promise<BookKeyLease> {
  const catalog = await loadCatalogForConfig();
  const entry: GeminiKeyEntry | undefined =
    selectedKeyId === undefined
      ? catalog.entries.find((candidate) => candidate.isPrimary)
      : catalog.entries.find((candidate) => candidate.id === selectedKeyId);

  if (!entry) {
    // No primary configured: the client reports the missing key itself.
    if (selectedKeyId === undefined) return { keyId: "", apiKey: "" };
    throw new BookGeminiKeyUnavailableError(selectedKeyId);
  }

  const availability = await store.getAvailability(entry.id, now);
  if (!availability.available && availability.record) {
    throw new BookGeminiKeyCoolingError(entry.id, availability.record, true);
  }
  return { keyId: entry.id, apiKey: entry.apiKey };
}

export async function resolveNextAvailableBookKey(
  currentKeyId: string,
  store: KeyCooldownStore,
  now: number,
): Promise<BookKeyLease | undefined> {
  const catalog = await loadCatalogForConfig();
  const currentIndex = catalog.entries.findIndex((entry) => entry.id === currentKeyId);
  const candidates = [...catalog.entries.slice(currentIndex + 1), ...catalog.entries.slice(0, currentIndex)];
  for (const entry of candidates) {
    if ((await store.getAvailability(entry.id, now)).available) return { keyId: entry.id, apiKey: entry.apiKey };
  }
  return undefined;
}

/**
 * Records a 429 quota cooldown before the caller rotates or shows any UI.
 * Only HTTP 429 cools a key.
 */
export async function recordKeyRateLimit(
  keyId: string,
  error: TtsProviderError,
  receivedAt: Date,
  store: KeyCooldownStore,
): Promise<BookGeminiKeyCoolingError> {
  const cooldown = parseGeminiCooldown(error, receivedAt);
  if (!cooldown) {
    throw error;
  }
  const result: RecordResult = await store.recordCooldown(keyId, {
    cooldownUntil: cooldown.cooldownUntil,
    source: cooldown.source,
  });
  if (!result.durable) {
    logger.warn("[BookKeyGate] Key cooldown write failed; cooldown is not durable");
  }
  return new BookGeminiKeyCoolingError(keyId, cooldown, result.durable);
}
