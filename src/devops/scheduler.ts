import type { DevopsCliClient } from "./client.js";
import type { DevopsTopicManager } from "./topic-manager.js";
import type { DevopsSettings, WatchdogCheckResult } from "./types.js";
import { renderWatchdogFinding } from "./formatter.js";
import { logger } from "../utils/logger.js";
import { t } from "../i18n/index.js";
import { AlertOutboxConsumer, type AlertOutbox } from "./alert-outbox.js";

function eventsSignature(result: WatchdogCheckResult): string {
  return result.events
    .map((event) => `${event.action}:${event.kind}:${event.pid}:${event.reasons.join(",")}`)
    .sort()
    .join("|");
}

export class DevopsScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isRunningCheck = false;
  private lastAlertSignature = "";
  private readonly alertOutbox: AlertOutbox;

  constructor(
    private readonly client: DevopsCliClient,
    private readonly topicManager: DevopsTopicManager,
    private readonly settings: Partial<DevopsSettings> = {},
    alertOutbox?: AlertOutbox,
  ) {
    this.alertOutbox = alertOutbox ?? new AlertOutboxConsumer(topicManager);
  }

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
      await this.alertOutbox.tick();
      const status = await this.client.status();
      await this.topicManager.updatePinnedDashboard(status, checkResult);

      // Alert only when the set of findings changes, so persistent findings do not spam the topic.
      const signature = eventsSignature(checkResult);
      if (signature !== this.lastAlertSignature) {
        if (checkResult.events.length > 0) {
          const details = checkResult.events.map(renderWatchdogFinding).join("\n");
          await this.topicManager.sendAlert(t("devops.alert.findings_changed", { details }));
        } else if (this.lastAlertSignature) {
          await this.topicManager.sendAlert(t("devops.alert.recovered"));
        }
        this.lastAlertSignature = signature;
      }

      return checkResult;
    } finally {
      this.isRunningCheck = false;
    }
  }
}
