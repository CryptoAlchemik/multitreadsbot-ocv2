import fs from "node:fs/promises";
import path from "node:path";

import {
  cleanupBotRuntime,
  createBot,
  startDevopsRuntime,
  startOrchestratorRuntime,
} from "../bot/index.js";
import { deliverPendingRestartNotice } from "../bot/commands/opencode-restart.js";
import { config } from "../config.js";
import { reconcileStoredModelSelection } from "../model/manager.js";
import {
  loadSettings,
  reconcileClaudeQuotaProtectionAtStartup,
} from "../settings/manager.js";
import {
  armClaudeQuotaRecoveryTimer,
  flushGeneralQuotaNotice,
  setGeneralQuotaSender,
} from "../quotas/protection-runtime.js";
import { makeGeneralQuotaSender } from "../quotas/general-notice-wiring.js";
import { flushTopicLedgerWrites } from "../settings/topic-ledger.js";
import { reconcileTopicBindingsOnStartup } from "../topic/reconcile-startup.js";
import { processManager } from "../process/manager.js";
import { warmupSessionDirectoryCache } from "../session/cache-manager.js";
import { createScheduledTaskRuntime } from "../scheduled-task/runtime.js";
import { createAppServerMonitorRuntime } from "../server-monitor/index.js";
import { getRuntimeMode } from "../runtime/mode.js";
import { getRuntimePaths } from "../runtime/paths.js";
import { flushTtsSessionState, initTtsSessionState } from "../tts/session-state.js";
import { initQuestionFormStore } from "../question/form-store.js";
import {
  flushBookProgressState,
  initBookProgressState,
  resumeRunningBooks,
} from "../book/progress.js";
import { flushBookSamplesState, initBookSamplesState } from "../book/samples.js";
import { clearServiceStateFile } from "../service/manager.js";
import { getServiceStateFilePathFromEnv, isServiceChildProcess } from "../service/runtime.js";
import { logger } from "../utils/logger.js";
import { getBotVersion } from "../utils/bot-version.js";

const SHUTDOWN_TIMEOUT_MS = 5000;

/**
 * Flushes pending ledger writes, but gives up at the shared shutdown deadline: a hung fsync must
 * not hold the process open. Failures are WARN, never a crash during shutdown.
 */
async function flushTopicLedgerWritesBefore(deadlineAt: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    timer = setTimeout(() => resolve("deadline"), Math.max(0, deadlineAt - Date.now()));
    timer.unref?.();
  });
  try {
    const outcome = await Promise.race([
      flushTopicLedgerWrites().then(() => "flushed" as const),
      deadline,
    ]);
    if (outcome === "deadline") {
      logger.warn(
        `[App] Topic ledger flush did not finish before the shutdown deadline (${SHUTDOWN_TIMEOUT_MS}ms); continuing shutdown`,
      );
    }
  } catch (error) {
    logger.warn("[App] Topic ledger flush failed during shutdown", error);
  } finally {
    clearTimeout(timer);
  }
}

/** Topic ledger reconcile must never stop the bot: any failure is a WARN. */
async function runTopicLedgerReconcile(): Promise<void> {
  try {
    await reconcileTopicBindingsOnStartup();
  } catch (error) {
    logger.warn("[TopicLedger] Startup reconcile failed; the bot continues without it", error);
  }
}

export async function startBotApp(): Promise<void> {
  const mode = getRuntimeMode();
  const runtimePaths = getRuntimePaths();
  const version = await getBotVersion();

  logger.info(`Starting OpenCode Telegram Group Topics Bot v${version}...`);
  logger.info(`Config loaded from ${runtimePaths.envFilePath}`);
  logger.info(`Allowed User IDs: ${config.telegram.allowedUserIds.join(", ")}`);
  logger.debug(`[Runtime] Application start mode: ${mode}`);

  await loadSettings();
  await runTopicLedgerReconcile();
  initTtsSessionState(path.join(runtimePaths.appHome, "tts-state.json"));
  initQuestionFormStore(path.join(runtimePaths.appHome, "question-forms.json"));
  initBookProgressState(path.join(runtimePaths.appHome, "book-state.json"));
  initBookSamplesState(path.join(runtimePaths.appHome, "book-samples.json"));
  await processManager.initialize();
  await reconcileStoredModelSelection();
  await reconcileClaudeQuotaProtectionAtStartup().catch((error: unknown) => {
    logger.warn("[Quota] Startup protection reconcile failed; protection stays", error);
  });
  await warmupSessionDirectoryCache();

  const bot = createBot();
  void resumeRunningBooks(bot.api);
  const scheduledTaskRuntime = createScheduledTaskRuntime(bot);
  scheduledTaskRuntime.start();
  startDevopsRuntime();
  startOrchestratorRuntime();

  const serverMonitorRuntime = config.serverMonitor.enabled
    ? createAppServerMonitorRuntime(bot)
    : null;
  serverMonitorRuntime?.start();
  // Timed fresh recheck at the recorded reset (AC-7). Armed once per boot; the startup reconcile
  // above already covers any reset that passed while the bot was down.
  // Installs the General sender once the bot exists, then arms the single recovery timer.
  setGeneralQuotaSender(makeGeneralQuotaSender(bot.api));
  armClaudeQuotaRecoveryTimer();
  // Fire-and-forget: a pending General notice must never delay bot start or shutdown.
  void flushGeneralQuotaNotice().catch((error: unknown) => {
    logger.warn("[Quota] Startup General notice flush failed; not rerouted", error);
  });

  let shutdownStarted = false;
  let serviceStateCleared = false;
  let shutdownTimeout: ReturnType<typeof setTimeout> | null = null;
  let shutdownDeadlineAt: number | null = null;

  const clearManagedServiceState = async (): Promise<void> => {
    if (!isServiceChildProcess() || serviceStateCleared) {
      return;
    }

    const stateFilePath = getServiceStateFilePathFromEnv();
    if (!stateFilePath) {
      return;
    }

    try {
      await fs.access(stateFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        serviceStateCleared = true;
        return;
      }

      throw error;
    }

    await clearServiceStateFile(stateFilePath);
    serviceStateCleared = true;
  };

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shutdownStarted) {
      return;
    }

    shutdownStarted = true;
    shutdownDeadlineAt = Date.now() + SHUTDOWN_TIMEOUT_MS;
    logger.info(`[App] Received ${signal}, shutting down...`);
    cleanupBotRuntime(`app_shutdown_${signal.toLowerCase()}`);
    scheduledTaskRuntime.stop();
    serverMonitorRuntime?.stop();
    flushTtsSessionState();
    flushBookProgressState();
    flushBookSamplesState();

    shutdownTimeout = setTimeout(() => {
      logger.warn(`[App] Shutdown did not finish in ${SHUTDOWN_TIMEOUT_MS}ms, forcing exit.`);
      process.exit(0);
    }, SHUTDOWN_TIMEOUT_MS);
    shutdownTimeout.unref?.();

    try {
      bot.stop();
    } catch (error) {
      logger.warn("[App] Failed to stop Telegram bot cleanly", error);
    }

    void clearManagedServiceState().catch((error) => {
      logger.warn("[App] Failed to clear managed service state", error);
    });
  };

  const handleSigint = (): void => shutdown("SIGINT");
  const handleSigterm = (): void => shutdown("SIGTERM");
  process.on("SIGINT", handleSigint);
  process.on("SIGTERM", handleSigterm);

  const webhookInfo = await bot.api.getWebhookInfo();
  if (webhookInfo.url) {
    logger.info(`[Bot] Webhook detected: ${webhookInfo.url}, removing...`);
    await bot.api.deleteWebhook();
    logger.info("[Bot] Webhook removed, switching to long polling");
  }

  try {
    await bot.start({
      onStart: (botInfo) => {
        logger.info(`Bot @${botInfo.username} started!`);
        void deliverPendingRestartNotice(bot.api);
      },
    });
  } finally {
    process.off("SIGINT", handleSigint);
    process.off("SIGTERM", handleSigterm);
    // The safety exit timer stays armed until the ledger flush is done: it is the last guard
    // against a hang below, and it shares the same deadline.
    const deadlineAt = shutdownDeadlineAt ?? Date.now() + SHUTDOWN_TIMEOUT_MS;
    cleanupBotRuntime("app_shutdown_complete");
    scheduledTaskRuntime.stop();
    serverMonitorRuntime?.stop();
    await clearManagedServiceState().catch((error) => {
      logger.warn("[App] Failed to clear managed service state", error);
    });
    await flushTopicLedgerWritesBefore(deadlineAt);
    if (shutdownTimeout) {
      clearTimeout(shutdownTimeout);
      shutdownTimeout = null;
    }
  }

  if (shutdownStarted) {
    // Background handles (SSE streams, timers) keep the event loop alive after polling stops.
    logger.info("[App] Shutdown complete");
    process.exit(0);
  }
}
