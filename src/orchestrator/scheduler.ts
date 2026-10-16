import { logger } from "../utils/logger.js";
import type { OrchestratorManager } from "./manager.js";

const DEFAULT_INTERVAL_MINUTES = 15;
const MIN_INTERVAL_MINUTES = 5;

export class OrchestratorScheduler {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly manager: OrchestratorManager,
    private readonly intervalMinutes: number = DEFAULT_INTERVAL_MINUTES,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    const minutes =
      Number.isFinite(this.intervalMinutes) && this.intervalMinutes >= MIN_INTERVAL_MINUTES
        ? this.intervalMinutes
        : DEFAULT_INTERVAL_MINUTES;

    this.timer = setInterval(
      () => {
        void this.manager.tick("timer").catch((error: unknown) => {
          logger.error("[OrchestratorScheduler] Periodic tick failed", error);
        });
      },
      minutes * 60 * 1000,
    );
    logger.info(`[OrchestratorScheduler] Started, interval ${minutes}m`);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info("[OrchestratorScheduler] Stopped");
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  async runNow(): Promise<void> {
    await this.manager.tick("manual");
  }
}
