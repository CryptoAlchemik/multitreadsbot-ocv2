import type { Context } from "grammy";
import type { DevopsTopicManager } from "../../devops/topic-manager.js";
import type { DevopsCliClient } from "../../devops/client.js";
import type { DevopsScheduler } from "../../devops/scheduler.js";
import { buildDevopsKeyboard } from "../../devops/keyboard.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

export async function handleDevopsCommand(
  ctx: Context,
  topicManager: DevopsTopicManager,
): Promise<void> {
  try {
    const threadId = await topicManager.ensureTopicExists();
    const keyboard = buildDevopsKeyboard();
    await ctx.reply(t("devops.command.topic_active", { threadId }), {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (err) {
    logger.error("[DevopsCommand] Failed to open topic:", err);
    await ctx.reply(t("devops.command.topic_failed"));
  }
}

export async function handleDevopsCheckCommand(
  ctx: Context,
  scheduler: DevopsScheduler,
): Promise<void> {
  await ctx.reply(t("devops.check.running"));
  try {
    const result = await scheduler.triggerCheckNow();
    if (result) {
      if (result.healthy) {
        await ctx.reply(t("devops.check.healthy"));
      } else {
        await ctx.reply(t("devops.check.findings", { count: result.events.length }));
      }
    } else {
      await ctx.reply(t("devops.check.in_progress"));
    }
  } catch (err) {
    logger.error("[DevopsCheckCommand] Error running check:", err);
    await ctx.reply(t("devops.check.failed"));
  }
}

export async function handleDevopsSyncCommand(
  ctx: Context,
  client: DevopsCliClient,
  topicManager: DevopsTopicManager,
): Promise<void> {
  await ctx.reply(t("devops.sync.running"));
  try {
    // extractTasks runs `extract-tasks`, which refreshes state/tasks.json; the systemd sync also reads that file.
    const extracted = await client.extractTasks();
    const result = await client.syncGithubPreview();
    const msg = t("devops.sync.preview", {
      extracted: extracted.extractedTasks,
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      errors: result.errors,
    });
    await ctx.reply(msg, { parse_mode: "HTML" });
    await topicManager.sendAlert(`🔄 ${msg}`);
  } catch (err) {
    logger.error("[DevopsSyncCommand] Error syncing tasks:", err);
    await ctx.reply(t("devops.sync.failed"));
  }
}

export async function handleDevopsReportCommand(
  ctx: Context,
  client: DevopsCliClient,
): Promise<void> {
  await ctx.reply(t("devops.report.running"));
  try {
    const reportText = await client.generateReport();
    let text = reportText;
    if (text.length > 4000) {
      text = text.slice(0, 3950) + "\n\n" + t("devops.truncated");
    }
    await ctx.reply(text);
  } catch (err) {
    logger.error("[DevopsReportCommand] Error generating report:", err);
    await ctx.reply(t("devops.report.failed"));
  }
}

export async function handleDevopsCallback(
  ctx: Context,
  deps: {
    client: DevopsCliClient;
    topicManager: DevopsTopicManager;
    scheduler: DevopsScheduler;
  },
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith("devops:")) {
    return false;
  }

  try {
    await ctx.answerCallbackQuery();
  } catch (err) {
    logger.debug("[DevopsCallback] answerCallbackQuery failed:", err);
  }

  if (data === "devops:check") {
    try {
      await ctx.reply(t("devops.check.running"));
      const res = await deps.scheduler.triggerCheckNow();
      if (res) {
        await ctx.reply(
          res.healthy
            ? t("devops.callback.check_healthy")
            : t("devops.callback.check_findings", { count: res.events.length }),
        );
      } else {
        await ctx.reply(t("devops.callback.check_in_progress"));
      }
    } catch (err) {
      logger.error("[DevopsCallback] Error running check:", err);
      await ctx.reply(t("devops.check.failed")).catch((replyError: unknown) => {
        logger.debug("[DevopsCallback] Failed to send check error reply:", replyError);
      });
    }
    return true;
  }

  if (data === "devops:sync") {
    await handleDevopsSyncCommand(ctx, deps.client, deps.topicManager);
    return true;
  }

  if (data === "devops:report") {
    await handleDevopsReportCommand(ctx, deps.client);
    return true;
  }

  if (data === "devops:refresh") {
    try {
      const status = await deps.client.status();
      await deps.topicManager.updatePinnedDashboard(status);
      await ctx.reply(t("devops.refresh.done"));
    } catch (err) {
      logger.error("[DevopsCallback] Error refreshing dashboard:", err);
      await ctx.reply(t("devops.refresh.failed"));
    }
    return true;
  }

  return false;
}
