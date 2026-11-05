import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";

/** Per-install secret file, kept in the bot data dir and never in the keys dir. */
export const KEY_ID_SECRET_FILE_NAME = "book-key-id.secret";

const SECRET_BYTES = 32;

/**
 * Reads the per-install key-ID secret, creating it on first use. Creation uses
 * `wx` so a concurrent creator cannot be overwritten; the loser re-reads the
 * winner's value. The file is mode 0600.
 */
export async function loadOrCreateKeyIdSecret(appHome: string): Promise<string> {
  const filePath = path.join(appHome, KEY_ID_SECRET_FILE_NAME);
  const existing = await readSecret(filePath);
  if (existing) return existing;

  await fs.mkdir(appHome, { recursive: true, mode: 0o700 });
  const secret = randomBytes(SECRET_BYTES).toString("hex");
  try {
    const handle = await fs.open(filePath, "wx", 0o600);
    try {
      await handle.writeFile(secret, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    logger.info("[BookKeyPool] Created key-ID secret");
    return secret;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const winner = await readSecret(filePath);
    if (!winner) throw new Error("Key-ID secret file is unreadable");
    return winner;
  }
}

async function readSecret(filePath: string): Promise<string | undefined> {
  try {
    const value = (await fs.readFile(filePath, "utf8")).trim();
    return value.length >= SECRET_BYTES * 2 ? value : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
