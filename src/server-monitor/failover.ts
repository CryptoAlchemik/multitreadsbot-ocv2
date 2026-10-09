import { execFile as defaultExecFile } from "node:child_process";
import { promisify } from "node:util";
import { logger } from "../utils/logger.js";
import type { FailoverCheckResult } from "./types.js";

const defaultExecFileAsync = promisify(defaultExecFile);

type ExecFileAsyncFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface RunBiohackingFailoverCheckOptions {
  readonly scriptPath?: string;
  readonly execFile?: ExecFileAsyncFn;
  readonly checkTimeoutMs?: number;
  readonly statusTimeoutMs?: number;
}

const DEFAULT_SCRIPT_PATH = "/usr/local/bin/biohacking-failover.sh";
const DEFAULT_CHECK_TIMEOUT_MS = 20_000;
const DEFAULT_STATUS_TIMEOUT_MS = 10_000;

export async function runBiohackingFailoverCheck(
  options: RunBiohackingFailoverCheckOptions = {},
): Promise<FailoverCheckResult> {
  const scriptPath = options.scriptPath ?? DEFAULT_SCRIPT_PATH;
  const execFn = options.execFile ?? (defaultExecFileAsync as unknown as ExecFileAsyncFn);
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const statusTimeoutMs = options.statusTimeoutMs ?? DEFAULT_STATUS_TIMEOUT_MS;

  const outputParts: string[] = [];
  let isSuccess = true;

  try {
    const checkRes = await execFn(scriptPath, ["check"], { timeout: checkTimeoutMs });
    const trimmedStdout = checkRes.stdout.trim();
    if (trimmedStdout.length > 0) {
      outputParts.push(trimmedStdout);
    }
    const trimmedStderr = checkRes.stderr.trim();
    if (trimmedStderr.length > 0) {
      outputParts.push(`stderr: ${trimmedStderr}`);
    }
  } catch (error) {
    isSuccess = false;
    const msg = error instanceof Error ? error.message : String(error);
    logger.warn(`[BiohackingFailover] check invocation failed: ${msg}`);
    outputParts.push(`Check failed: ${msg}`);
  }

  try {
    const statusRes = await execFn(scriptPath, ["--status"], { timeout: statusTimeoutMs });
    const trimmedStatus = statusRes.stdout.trim();
    if (trimmedStatus.length > 0) {
      outputParts.push(trimmedStatus);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.warn(`[BiohackingFailover] status invocation failed: ${msg}`);
    outputParts.push(`Status fetch failed: ${msg}`);
  }

  return {
    success: isSuccess,
    output: outputParts.join("\n\n").trim(),
  };
}
