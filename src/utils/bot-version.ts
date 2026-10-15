import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { logger } from "./logger.js";

const execFileAsync = promisify(execFile);

const RELEASE_BRANCHES = new Set(["main", "master"]);

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));

let cachedBotVersion: string | null = null;

/**
 * Composes the display version from a semver version and the current git branch.
 *
 * Release branches (`main`, `master`) produce the plain version, while any other
 * branch (a test/dev branch) is appended as a suffix, e.g. `0.19.1-feature/foo`.
 */
export function formatBotVersion(version: string, branch: string | null): string {
  if (!branch || branch === "HEAD" || RELEASE_BRANCHES.has(branch)) {
    return version;
  }
  return `${version}-${branch}`;
}

async function readVersionFile(url: URL): Promise<string | null> {
  const content = await readFile(url, "utf-8");
  const parsed = JSON.parse(content) as { version?: string };
  return parsed.version ?? null;
}

// Prefer the version recorded at build time (dist/build-info.json) so the reported
// version always matches the compiled code; package.json is only a fallback for
// runs that were not produced by `npm run build`.
async function readPackageJsonVersion(): Promise<string | null> {
  try {
    return await readVersionFile(new URL("../build-info.json", import.meta.url));
  } catch {
    // No build info next to the compiled code; fall back to package.json.
  }
  try {
    return await readVersionFile(new URL("../../package.json", import.meta.url));
  } catch (error) {
    logger.warn("[BotVersion] Failed to read package.json version", error);
    return null;
  }
}

async function readGitBranch(): Promise<string | null> {
  try {
    // Only trust git when the bot itself is a checkout, not a package nested in another repo.
    await access(path.join(PROJECT_ROOT, ".git"));
    const { stdout } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: PROJECT_ROOT,
      timeout: 2000,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Returns the bot version, optionally suffixed with the current git branch when
 * running from a non-release branch. The result is cached for the process lifetime.
 */
export async function getBotVersion(): Promise<string> {
  if (cachedBotVersion !== null) {
    return cachedBotVersion;
  }

  const version = await readPackageJsonVersion();
  const branch = await readGitBranch();
  cachedBotVersion = formatBotVersion(version ?? "unknown", branch);
  return cachedBotVersion;
}