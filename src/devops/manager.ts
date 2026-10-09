import { DevopsCliClient } from "./client.js";
import { DevopsTopicManager, type DevopsSettingsManager } from "./topic-manager.js";
import { DevopsScheduler } from "./scheduler.js";
import type { DevopsSettings } from "./types.js";
import type { Api } from "grammy";

export class DevopsManager {
  readonly client: DevopsCliClient;
  readonly topicManager: DevopsTopicManager;
  readonly scheduler: DevopsScheduler;

  constructor(
    api: Api,
    chatId: number,
    settingsManager: DevopsSettingsManager,
    settings?: Partial<DevopsSettings>,
  ) {
    this.client = new DevopsCliClient({ cliPath: settings?.cliPath, cwd: settings?.cwd });
    this.topicManager = new DevopsTopicManager(api, chatId, settingsManager);
    this.scheduler = new DevopsScheduler(this.client, this.topicManager, settings);
  }

  async start(): Promise<void> {
    await this.topicManager.ensureTopicExists();
    this.scheduler.start();
  }

  stop(): void {
    this.scheduler.stop();
  }
}
