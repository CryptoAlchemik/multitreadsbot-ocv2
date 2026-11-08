import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";

export const GEMINI_KEY_FILE_MAX_BYTES = 4096;

/** O_NOFOLLOW where the platform has it; 0 elsewhere (lstat still rejects symlinks). */
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

const KNOWN_FIELDS = new Set([
  "gemini_api_key",
  "key_name",
  "project",
  "tts_models",
  "stt_models",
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
  | "unreadable"
  | "duplicate";

/** Public, key-free view of a pool entry; safe for menus, logs and other consumers. */
export interface GeminiKeyListEntry {
  /** Opaque keyed ID; never derived from a file name or the key value. */
  id: string;
  /** Neutral UI label: "Primary key" or "Key N". */
  label: string;
  isPrimary: boolean;
}

/** Internal entry; `apiKey` stays inside the lease and resolve API. */
export interface GeminiKeyEntry extends GeminiKeyListEntry {
  apiKey: string;
  /** STT models this key opted into via `stt_models`; empty means the key is not used for STT. */
  sttModels: string[];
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

type ParsedRecord =
  | { ok: true; apiKey: string; sttModels: string[] }
  | { ok: false; reason: GeminiKeySkipReason };

interface CatalogInput {
  keysDir: string;
  primaryKey: string;
  /** Per-install secret; IDs are HMACs so they cannot be recomputed from a key value. */
  idSecret: string;
}

let cached: { cacheKey: string; catalog: GeminiKeyCatalog } | undefined;

export function digestKey(idSecret: string, apiKey: string): string {
  return createHmac("sha256", idSecret).update(apiKey).digest("hex").slice(0, 16);
}

/** Names, sizes and mtimes of the candidate files; any change invalidates the cache. */
async function directorySignature(keysDir: string): Promise<string> {
  if (!keysDir) return "";
  const names = (await readdir(keysDir)).filter((name) => name.endsWith(".json")).sort();
  const parts = await Promise.all(
    names.map(async (name) => {
      const stats = await lstat(path.join(keysDir, name)).catch(() => undefined);
      return `${name}:${stats?.size ?? -1}:${stats?.mtimeMs ?? -1}:${stats?.ino ?? -1}`;
    }),
  );
  return parts.join("|");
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
  const stt = fields.stt_models;
  if (stt !== undefined && (!Array.isArray(stt) || stt.some((m) => typeof m !== "string"))) {
    return { ok: false, reason: "schema" };
  }
  return {
    ok: true,
    apiKey: apiKey.trim(),
    sttModels: Array.isArray(stt) ? (stt as string[]) : [],
  };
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

/** Reads a candidate without following symlinks where the platform supports O_NOFOLLOW. */
async function readCandidate(filePath: string): Promise<ParsedRecord> {
  let stats;
  try {
    stats = await lstat(filePath);
  } catch (error) {
    return { ok: false, reason: unreadableReason(error) };
  }
  if (stats.isSymbolicLink()) {
    return { ok: false, reason: "symlink" };
  }
  if ((stats.mode & 0o077) !== 0) {
    return { ok: false, reason: "permissions" };
  }
  if (!stats.isFile() || stats.size > GEMINI_KEY_FILE_MAX_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  let raw: string;
  try {
    raw = await readFile(filePath, { encoding: "utf8", flag: fs.constants.O_RDONLY | NOFOLLOW });
  } catch (error) {
    return { ok: false, reason: unreadableReason(error) };
  }
  return parseRecord(raw);
}

/** Only permission problems and ELOOP (a symlink race) get their own labels; the rest is a read failure. */
function unreadableReason(error: unknown): GeminiKeySkipReason {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "EACCES" || code === "EPERM") return "permissions";
  if (code === "ELOOP") return "symlink";
  return "unreadable";
}

async function buildCatalog({ keysDir, primaryKey, idSecret }: CatalogInput): Promise<GeminiKeyCatalog> {
  const entries: GeminiKeyEntry[] = [];
  const skipped: GeminiKeySkip[] = [];
  const seen = new Set<string>();
  const primary = primaryKey.trim();
  if (primary) {
    seen.add(primary);
    entries.push({
      id: digestKey(idSecret, primary),
      label: "Primary key",
      isPrimary: true,
      apiKey: primary,
      sttModels: [],
    });
  }
  if (!keysDir) {
    return { entries, skipped };
  }

  await assertSafeDirectory(keysDir);
  const names = (await readdir(keysDir)).filter((name) => name.endsWith(".json")).sort();
  for (const [index, name] of names.entries()) {
    const result = await readCandidate(path.join(keysDir, name)).catch(
      (error: unknown): ParsedRecord => ({ ok: false, reason: unreadableReason(error) }),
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
      id: digestKey(idSecret, result.apiKey),
      label: `Key ${poolNumber}`,
      isPrimary: false,
      apiKey: result.apiKey,
      sttModels: result.sttModels,
    });
  }
  logger.debug(`[BookKeyPool] Loaded ${entries.length} entries from ${keysDir}`);
  return { entries, skipped };
}

/**
 * Loads the Gemini key catalog. An empty `keysDir` disables the pool and yields
 * only the primary key. The cache is keyed by the directory signature and the
 * primary key, so removed or changed files apply without a restart.
 */
export async function loadGeminiKeyCatalog(input: CatalogInput): Promise<GeminiKeyCatalog> {
  const signature = await directorySignature(input.keysDir).catch(() => "unavailable");
  const identity = createHash("sha256")
    .update(input.primaryKey.trim())
    .update("\0")
    .update(input.idSecret)
    .digest("hex");
  const cacheKey = `${input.keysDir}\0${identity}\0${signature}`;
  if (cached?.cacheKey === cacheKey) {
    return cached.catalog;
  }
  const catalog = await buildCatalog(input);
  cached = { cacheKey, catalog };
  return catalog;
}
