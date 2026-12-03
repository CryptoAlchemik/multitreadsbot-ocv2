import { beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureTestEnvironment } from "./helpers/test-environment.js";
import { resetSingletonState } from "./helpers/reset-singleton-state.js";

const downloadRoot = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bot-test-mcp-")), "downloads");
fs.mkdirSync(downloadRoot);
vi.stubEnv("MCP_TELEGRAM_DOWNLOAD_ROOT", downloadRoot);

const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bot-test-scratch-"));
process.env.OPENCODE_SCRATCH_DIR = scratchRoot;

ensureTestEnvironment();

beforeEach(() => {
  ensureTestEnvironment();
  vi.stubEnv("MCP_TELEGRAM_DOWNLOAD_ROOT", downloadRoot);
  return resetSingletonState();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("MCP_TELEGRAM_DOWNLOAD_ROOT", downloadRoot);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  ensureTestEnvironment();
  return resetSingletonState();
});

process.on("exit", () => {
  fs.rmSync(downloadRoot, { recursive: true, force: true });
  fs.rmSync(scratchRoot, { recursive: true, force: true });
});
