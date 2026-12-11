import fs from "node:fs/promises";
import path from "node:path";

export interface AtomicWriteOps {
  rename?: (from: string, to: string) => Promise<void>;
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
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  );

  try {
    const handle = await fs.open(tempPath, "w");
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
