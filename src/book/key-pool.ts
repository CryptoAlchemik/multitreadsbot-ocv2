import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";

export const GEMINI_KEY_FILE_MAX_BYTES = 4096;

const KNOWN_FIELDS = new Set([
  "gemini_api_key",
  "key_name",
  "project",
  "tts_models",
  "created",
  "project_number",
  "account",
  "tier",
]);

const OAUTH_FIELDS = ["client_id", "client_secret", "refresh_token", "access_token"];

export type GeminiKeyDirReason = "dir-unavailable" | "dir-unsafe";

export type GeminiKeySkipReason =
  | "permissions"
  | "symlink"
  | "too-large"
  | "invalid-json"
  | "oauth-shape"
  | "unknown-field"
  | "empty-key"
  | "schema"
  | "duplicate";

export interface GeminiKeyEntry {
  /** Opaque digest-based ID; never derived from a file name. */
  id: string;
  /** Neutral UI label: "Primary key" or "Key N". */
  label: string;
  isPrimary: boolean;
  apiKey: string;
}

export interface GeminiKeySkip {
  index: number;
  reason: GeminiKeySkipReason;
}

export interface GeminiKeyCatalog {
  entries: GeminiKeyEntry[];
  skipped: GeminiKeySkip[];
}

export class GeminiKeyPoolConfigError extends Error {
  constructor(readonly reason: GeminiKeyDirReason) {
    super("Gemini key directory is unusable");
    this.name = "GeminiKeyPoolConfigError";
  }
}

type ParsedRecord = { ok: true; apiKey: string } | { ok: false; reason: GeminiKeySkipReason };

interface CatalogInput {
  keysDir: string;
  primaryKey: string;
}

let cached: { cacheKey: string; catalog: GeminiKeyCatalog } | undefined;

export function digestKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
}

function parseRecord(raw: string): ParsedRecord {
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { ok: false, reason: "schema" };
  }
  const fields = json as Record<string, unknown>;
  if (OAUTH_FIELDS.some((field) => field in fields)) {
    return { ok: false, reason: "oauth-shape" };
  }
  if (Object.keys(fields).some((field) => !KNOWN_FIELDS.has(field))) {
    return { ok: false, reason: "unknown-field" };
  }
  const apiKey = fields.gemini_api_key;
  if (typeof apiKey !== "string") {
    return { ok: false, reason: "schema" };
  }
  if (!apiKey.trim()) {
    return { ok: false, reason: "empty-key" };
  }
  const tts = fields.tts_models;
  if (tts !== undefined && (!Array.isArray(tts) || tts.some((m) => typeof m !== "string"))) {
    return { ok: false, reason: "schema" };
  }
  return { ok: true, apiKey: apiKey.trim() };
}

async function assertSafeDirectory(keysDir: string): Promise<void> {
  let stats;
  try {
    stats = await lstat(keysDir);
  } catch {
    throw new GeminiKeyPoolConfigError("dir-unavailable");
  }
  if (stats.isSymbolicLink()) {
    throw new GeminiKeyPoolConfigError("dir-unsafe");
  }
  if (!stats.isDirectory()) {
    throw new GeminiKeyPoolConfigError("dir-unavailable");
  }
  if ((stats.mode & 0o022) !== 0) {
    throw new GeminiKeyPoolConfigError("dir-unsafe");
  }
}

async function readCandidate(filePath: string): Promise<ParsedRecord> {
  const stats = await lstat(filePath);
  if (stats.isSymbolicLink()) {
    return { ok: false, reason: "symlink" };
  }
  if ((stats.mode & 0o077) !== 0) {
    return { ok: false, reason: "permissions" };
  }
  if (!stats.isFile() || stats.size > GEMINI_KEY_FILE_MAX_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  return parseRecord(await readFile(filePath, "utf8"));
}

async function buildCatalog({ keysDir, primaryKey }: CatalogInput): Promise<GeminiKeyCatalog> {
  const entries: GeminiKeyEntry[] = [];
  const skipped: GeminiKeySkip[] = [];
  const seen = new Set<string>();
  const primary = primaryKey.trim();
  if (primary) {
    seen.add(primary);
    entries.push({ id: digestKey(primary), label: "Primary key", isPrimary: true, apiKey: primary });
  }
  if (!keysDir) {
    return { entries, skipped };
  }

  await assertSafeDirectory(keysDir);
  const names = (await readdir(keysDir)).filter((name) => name.endsWith(".json")).sort();
  for (const [index, name] of names.entries()) {
    const result = await readCandidate(path.join(keysDir, name)).catch(
      (): ParsedRecord => ({ ok: false, reason: "schema" }),
    );
    if (!result.ok) {
      skipped.push({ index, reason: result.reason });
      logger.warn(`[BookKeyPool] Skipped candidate #${index}: ${result.reason}`);
      continue;
    }
    if (seen.has(result.apiKey)) {
      skipped.push({ index, reason: "duplicate" });
      continue;
    }
    seen.add(result.apiKey);
    const poolNumber = entries.length - (primary ? 1 : 0) + 1;
    entries.push({
      id: digestKey(result.apiKey),
      label: `Key ${poolNumber}`,
      isPrimary: false,
      apiKey: result.apiKey,
    });
  }
  logger.debug(`[BookKeyPool] Loaded ${entries.length} entries from ${keysDir}`);
  return { entries, skipped };
}

/**
 * Loads the Gemini key catalog. An empty `keysDir` disables the pool and yields
 * only the primary key. Results are cached per directory and primary-key digest.
 */
export async function loadGeminiKeyCatalog(input: CatalogInput): Promise<GeminiKeyCatalog> {
  const cacheKey = `${input.keysDir}\0${digestKey(input.primaryKey.trim())}`;
  if (cached?.cacheKey === cacheKey) {
    return cached.catalog;
  }
  const catalog = await buildCatalog(input);
  cached = { cacheKey, catalog };
  return catalog;
}
