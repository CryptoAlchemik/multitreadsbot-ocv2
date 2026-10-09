import type { Context } from "grammy";
import type { DevopsTopicManager } from "../../devops/topic-manager.js";
import type { DevopsCliClient } from "../../devops/client.js";
import type { DevopsScheduler } from "../../devops/scheduler.js";
import { buildDevopsKeyboard } from "../../devops/keyboard.js";
import { logger } from "../../utils/logger.js";

export async function handleDevopsCommand(
  ctx: Context,
  topicManager: DevopsTopicManager,
): Promise<void> {
  try {
    const threadId = await topicManager.ensureTopicExists();
    const keyboard = buildDevopsKeyboard();
    await ctx.reply(
      `🛠 <b>DevOps &amp; System Health</b>\n\nForum topic active (thread ID: <code>${threadId}</code>).\nUse buttons below to run checks, sync tasks, or view reports:`,
      {
        parse_mode: "HTML",
        reply_markup: keyboard,
      },
    );
  } catch (err) {
    logger.error("[DevopsCommand] Failed to open topic:", err);
    await ctx.reply("❌ Failed to access DevOps topic.");
  }
}

export async function handleDevopsCheckCommand(
  ctx: Context,
  scheduler: DevopsScheduler,
): Promise<void> {
  await ctx.reply("🔍 Running watchdog health check...");
  try {
    const result = await scheduler.triggerCheckNow();
    if (result) {
      if (result.healthy) {
        await ctx.reply("✅ All services and processes are healthy.");
      } else {
        await ctx.reply(`⚠️ Watchdog reported ${result.events.length} finding(s). Details are in the DevOps topic.`);
      }
    } else {
      await ctx.reply("⏳ A watchdog check is already in progress.");
    }
  } catch (err) {
    logger.error("[DevopsCheckCommand] Error running check:", err);
    await ctx.reply("❌ Error running watchdog check.");
  }
}

export async function handleDevopsSyncCommand(
  ctx: Context,
  client: DevopsCliClient,
  topicManager: DevopsTopicManager,
): Promise<void> {
  await ctx.reply("🔄 Extracting tasks and previewing GitHub sync (dry run)...");
  try {
    // extractTasks runs `extract-tasks`, which refreshes state/tasks.json; the systemd sync also reads that file.
    const extracted = await client.extractTasks();
    const result = await client.syncGithubPreview();
    const msg =
      `<b>GitHub task sync preview (dry run)</b>\n` +
      `Extracted tasks: ${extracted.extractedTasks}\n` +
      `Would create: ${result.created} | update: ${result.updated} | skip: ${result.skipped} | errors: ${result.errors}`;
    await ctx.reply(msg, { parse_mode: "HTML" });
    await topicManager.sendAlert(`🔄 ${msg}`);
  } catch (err) {
    logger.error("[DevopsSyncCommand] Error syncing tasks:", err);
    await ctx.reply("❌ Error syncing tasks with GitHub.");
  }
}

export async function handleDevopsReportCommand(
  ctx: Context,
  client: DevopsCliClient,
): Promise<void> {
  await ctx.reply("📊 Fetching latest operations report...");
  try {
    const reportText = await client.generateReport();
    let text = reportText;
    if (text.length > 4000) {
      text = text.slice(0, 3950) + "\n\n...[truncated]";
    }
    await ctx.reply(text);
  } catch (err) {
    logger.error("[DevopsReportCommand] Error generating report:", err);
    await ctx.reply("❌ Error generating DevOps report.");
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
      await ctx.reply("🔍 Running watchdog health check...");
      const res = await deps.scheduler.triggerCheckNow();
      if (res) {
        await ctx.reply(
          res.healthy
            ? "✅ All systems healthy!"
            : `⚠️ Watchdog reported ${res.events.length} finding(s).`,
        );
      } else {
        await ctx.reply("⏳ Check already in progress.");
      }
    } catch (err) {
      logger.error("[DevopsCallback] Error running check:", err);
      await ctx.reply("❌ Error running watchdog check.").catch((replyError: unknown) => {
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
      await ctx.reply("♻️ Dashboard refreshed.");
    } catch (err) {
      logger.error("[DevopsCallback] Error refreshing dashboard:", err);
      await ctx.reply("❌ Failed to refresh dashboard.");
    }
    return true;
  }

  return false;
}
