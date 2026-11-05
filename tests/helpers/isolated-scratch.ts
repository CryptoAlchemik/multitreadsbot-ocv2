import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

/**
 * Gives every test its own book scratch root (`OPENCODE_SCRATCH_DIR`), so parallel
 * test files never share fixed book directories. Returns a getter for the root.
 */
export function useIsolatedScratchDir(): () => string {
  let root = "";
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env.OPENCODE_SCRATCH_DIR;
    root = mkdtempSync(path.join(os.tmpdir(), "book-scratch-"));
    process.env.OPENCODE_SCRATCH_DIR = root;
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.OPENCODE_SCRATCH_DIR;
    else process.env.OPENCODE_SCRATCH_DIR = saved;
    rmSync(root, { recursive: true, force: true });
  });

  return () => root;
}
