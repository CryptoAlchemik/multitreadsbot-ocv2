import type { DevopsCliClient } from "./client.js";
import type { DevopsTopicManager } from "./topic-manager.js";
import type { DevopsSettings, WatchdogCheckResult } from "./types.js";
import { esc } from "./formatter.js";
import { logger } from "../utils/logger.js";

function eventsSignature(result: WatchdogCheckResult): string {
  return result.events
    .map((event) => `${event.action}:${event.kind}:${event.reasons.join(",")}`)
    .sort()
    .join("|");
}

export class DevopsScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunningCheck = false;
  private lastAlertSignature = "";

  constructor(
    private readonly client: DevopsCliClient,
    private readonly topicManager: DevopsTopicManager,
    private readonly settings: Partial<DevopsSettings> = {},
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    const configuredMinutes = this.settings.checkIntervalMinutes;
    const intervalMinutes =
      configuredMinutes !== undefined && Number.isFinite(configuredMinutes) && configuredMinutes >= 1
        ? configuredMinutes
        : 10;
    const intervalMs = intervalMinutes * 60 * 1000;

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
      const checkResult = await this.client.watchdogCheck();
      const status = await this.client.status();
      await this.topicManager.updatePinnedDashboard(status, checkResult);

      // Alert only when the set of findings changes, so persistent findings do not spam the topic.
      const signature = eventsSignature(checkResult);
      if (signature !== this.lastAlertSignature) {
        if (checkResult.events.length > 0) {
          const details = checkResult.events
            .map(
              (event) =>
                `• ${esc(event.action)}: <code>${esc(event.kind)}</code> pid ${event.pid} (${esc(event.reasons.join(", ") || "-")})`,
            )
            .join("\n");
          await this.topicManager.sendAlert(`🚨 <b>Watchdog findings changed</b>\n\n${details}`);
        } else if (this.lastAlertSignature) {
          await this.topicManager.sendAlert("✅ <b>Watchdog recovered</b>: no findings.");
        }
        this.lastAlertSignature = signature;
      }

      return checkResult;
    } finally {
      this.isRunningCheck = false;
    }
  }
}
