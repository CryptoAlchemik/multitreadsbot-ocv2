import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";

const HEALTH_TIMEOUT_MS = 1_000;
const START_TIMEOUT_MS = 30_000;
const START_POLL_INTERVAL_MS = 250;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

let startInFlight: Promise<void> | null = null;

function baseUrl(): string {
  return config.tts.piperApiUrl.replace(/\/+$/, "");
}

/** True when the bot is configured to start the local Piper service on demand. */
export function isPiperAutostartEnabled(): boolean {
  if (!config.tts.piperStartCmd) {
    return false;
  }

  try {
    return LOCAL_HOSTS.has(new URL(baseUrl()).hostname);
  } catch {
    return false;
  }
}

async function isHealthy(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl()}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function buildServiceEnv(): NodeJS.ProcessEnv {
  const url = new URL(baseUrl());
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PIPER_HOST: url.hostname.replace(/^\[|\]$/g, ""),
    PIPER_EXIT_ON_IDLE: "true",
    PIPER_IDLE_SECONDS: String(config.tts.piperIdleSeconds),
    PIPER_KEEP_LOADED_WHEN_TTS_ENABLED: config.tts.piperKeepLoaded ? "true" : "false",
    PIPER_SETTINGS_FILE: getRuntimePaths().settingsFilePath,
  };

  if (url.port) {
    env.PIPER_PORT = url.port;
  }

  return env;
}

function startProcess(): Promise<void> {
  const logsDir = getRuntimePaths().logsDirPath;
  fs.mkdirSync(logsDir, { recursive: true });
  const logFd = fs.openSync(path.join(logsDir, "piper-service.log"), "a");

  logger.info(`[TTS] Starting Piper service: ${config.tts.piperStartCmd}`);

  const child = spawn("/bin/sh", ["-c", config.tts.piperStartCmd], {
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: buildServiceEnv(),
  });
  fs.closeSync(logFd);

  let exitReason: string | null = null;
  child.on("exit", (code, signal) => {
    exitReason = `exit code ${code ?? "none"}, signal ${signal ?? "none"}`;
  });
  child.on("error", (error) => {
    exitReason = error.message;
  });
  child.unref();

  return (async () => {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await isHealthy()) {
        logger.info("[TTS] Piper service is ready");
        return;
      }

      // A second bot instance may have won the port race; the service is then healthy.
      if (exitReason !== null) {
        if (await isHealthy()) {
          return;
        }
        throw new Error(`Piper service exited during startup (${exitReason})`);
      }

      await new Promise((resolve) => setTimeout(resolve, START_POLL_INTERVAL_MS));
    }

    throw new Error(`Piper service did not become ready within ${START_TIMEOUT_MS / 1000}s`);
  })();
}

/**
 * Makes sure the local Piper service answers on `TTS_PIPER_API_URL`, starting it with
 * `TTS_PIPER_START_CMD` when needed. A no-op when autostart is not configured.
 */
export async function ensurePiperService(): Promise<void> {
  if (!isPiperAutostartEnabled()) {
    return;
  }

  if (startInFlight) {
    return startInFlight;
  }

  if (await isHealthy()) {
    return;
  }

  startInFlight = startProcess().finally(() => {
    startInFlight = null;
  });
  return startInFlight;
}
