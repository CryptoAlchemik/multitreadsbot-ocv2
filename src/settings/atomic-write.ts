import fs from "node:fs/promises";
import path from "node:path";

export interface AtomicWriteOps {
  rename?: (from: string, to: string) => Promise<void>;
  syncDirectory?: (directory: string) => Promise<void>;
}

async function syncDirectory(directory: string): Promise<void> {
  const handle = await fs.open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Mode of an existing file, or undefined when the target does not exist yet. */
async function existingMode(filePath: string): Promise<number | undefined> {
  try {
    return (await fs.stat(filePath)).mode & 0o777;
  } catch {
    return undefined;
  }
}

/**
 * Writes `content` to a temp file next to `filePath`, fsyncs it, then renames it over
 * the target. A crash before the rename leaves the previous file untouched.
 */
export async function writeFileAtomically(
  filePath: string,
  content: string,
  ops: AtomicWriteOps = {},
): Promise<void> {
  const rename = ops.rename ?? fs.rename;
  const syncDir = ops.syncDirectory ?? syncDirectory;
  const mode = await existingMode(filePath);
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );

  try {
    const handle = await fs.open(tempPath, "w", mode ?? 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (mode !== undefined) {
      // open() applies umask; restore the exact mode of the file being replaced.
      await fs.chmod(tempPath, mode);
    }
    await rename(tempPath, filePath);
    await syncDir(path.dirname(filePath));
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
