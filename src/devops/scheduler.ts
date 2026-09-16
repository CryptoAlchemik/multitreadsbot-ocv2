import type { DevopsCliClient } from "./client.js";
import type { DevopsTopicManager } from "./topic-manager.js";
import type { DevopsSettings, WatchdogCheckResult } from "./types.js";
import { logger } from "../utils/logger.js";

export class DevopsScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunningCheck = false;
  private lastAlertActive = false;

  constructor(
    private readonly client: DevopsCliClient,
    private readonly topicManager: DevopsTopicManager,
    private readonly settings: Partial<DevopsSettings> = {},
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    const intervalMinutes = this.settings.checkIntervalMinutes ?? 10;
    const intervalMs = Math.max(1, intervalMinutes) * 60 * 1000;

    this.timer = setInterval(() => {
      void this.triggerCheckNow().catch((err: unknown) => {
        logger.error("[DevopsScheduler] Periodic check failed:", err);
      });
    }, intervalMs);
    logger.info(`[DevopsScheduler] Started watchdog timer every ${intervalMinutes}m`);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info("[DevopsScheduler] Stopped watchdog timer");
    }
  }

  async triggerCheckNow(): Promise<WatchdogCheckResult | undefined> {
    if (this.isRunningCheck) {
      return undefined;
    }
    this.isRunningCheck = true;

    try {
      const checkFn =
        typeof this.client.watchdogCheck === "function"
          ? () => this.client.watchdogCheck()
          : () => (this.client as unknown as { runWatchdogCheck: () => Promise<WatchdogCheckResult> }).runWatchdogCheck();

      const checkResult = await checkFn();

      const status = await this.client.status();
      await this.topicManager.updatePinnedDashboard(status, checkResult);

      if (!checkResult.healthy && checkResult.hungProcesses.length > 0) {
        this.lastAlertActive = true;
        const details = checkResult.hungProcesses
          .map((p) => `• PID ${p.pid}: <code>${p.comm}</code> (${p.hungReason || "hung"})`)
          .join("\n");
        const alertMsg = `🚨 <b>Watchdog Alert: Hung Processes Detected</b>\n\n${details}`;
        await this.topicManager.sendAlert(alertMsg);
      } else if (this.lastAlertActive) {
        this.lastAlertActive = false;
        await this.topicManager.sendAlert("✅ <b>Watchdog Recovered</b>: All processes are running normally.");
      }

      return checkResult;
    } finally {
      this.isRunningCheck = false;
    }
  }
}
