import { CommandContext, Context } from "grammy";
import { getClientForScope } from "../../server/client-scope.js";
import { listAllSessions } from "../../opencode/session/sessions.js";
import { serverManagementManager } from "../../server/management.js";
import { isRemoteStackServer, remoteServerAvailabilityManager } from "../../server/availability.js";
import { getCurrentSession } from "../../session/manager.js";
import { getCurrentProject, isTtsEnabled } from "../../settings/manager.js";
import { fetchCurrentAgent } from "../../agent/manager.js";
import { getAgentDisplayName } from "../../agent/types.js";
import { fetchCurrentModel } from "../../model/manager.js";
import { formatModelForDisplay } from "../../model/types.js";
import { processManager } from "../../process/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { pinnedMessageManager } from "../../pinned/manager.js";
import { checkStackServices, type ServiceStatus } from "../../service/stack-status.js";
import { logger } from "../../utils/logger.js";
import { getBotVersion } from "../../utils/bot-version.js";
import { t } from "../../i18n/index.js";
import { createDmKeyboard } from "../utils/keyboard.js";
import { getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";

interface StackStatusJson {
  services?: ServiceStatus[];
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function parseTextStackStatus(stdout: string): ServiceStatus[] {
  const services: ServiceStatus[] = [];
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let index = 0; index < lines.length; index += 1) {
    const nameLine = lines[index];
    if (!nameLine?.endsWith(":")) {
      continue;
    }

    const name = nameLine.slice(0, -1);
    const state = lines[index + 1]?.toLowerCase() ?? "";
    index += 1;

    if (state.includes("disabled in stack")) {
      continue;
    }

    services.push({
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || name,
      name,
      enabled: true,
      running: state.startsWith("running") || state.startsWith("use systemctl status"),
      healthy: null,
      version: state.startsWith("running") ? state.replace(/^running\s+/, "") : null,
    });
  }

  return services;
}

function parseStackStatus(stdout: string | undefined): ServiceStatus[] {
  if (!stdout) {
    return [];
  }

  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return parseTextStackStatus(trimmed);
  }

  try {
    const parsed = JSON.parse(trimmed) as StackStatusJson;
    return Array.isArray(parsed.services) ? parsed.services : [];
  } catch (error) {
    logger.warn("[StatusCommand] Could not parse stack status JSON", error);
    return parseTextStackStatus(trimmed);
  }
}

export async function statusCommand(ctx: CommandContext<Context>) {
  try {
    const scopeKey = getScopeKeyFromContext(ctx);
    const scope = getScopeFromContext(ctx);
    const usePinned = ctx.chat?.type !== "private";
    const isPrivateChat = ctx.chat?.type === "private";
    const { client, server } = await getClientForScope(scopeKey);
    const data = await withTimeout(client.server.info(), 5000, "OpenCode health check");

    const useLegacyLocalStackCheck =
      server.management.mode === "stack" &&
      !server.management.sshAlias &&
      server.management.statusFormat !== "json";
    const stackServices = useLegacyLocalStackCheck
      ? await withTimeout(checkStackServices(), 5000, "local stack status")
      : parseStackStatus(
          (
            await withTimeout(
              isRemoteStackServer(server) && scope
                ? remoteServerAvailabilityManager.run(server, "status", {
                    chatId: scope.chatId,
                    threadId: scope.threadId,
                  }).then((availability) => {
                    if (availability.kind === "unavailable") {
                      throw new Error("Remote server is unavailable");
                    }
                    return availability.result;
                  })
                : serverManagementManager.run(server, "status"),
              7000,
              `stack status for ${server.id}`,
            )
          ).stdout,
        );

    function formatStackSection(): string {
      if (stackServices.length === 0) {
        return "";
      }
      let section = `\n${t("status.stack.header")}\n`;
      for (const svc of stackServices) {
        const icon = svc.running
          ? t("status.stack.icon.running")
          : t("status.stack.icon.stopped");
        let line = t("status.stack.service", { icon, name: svc.name });
        if (svc.version) {
          line += ` ${svc.version.startsWith("v") ? svc.version : `v${svc.version}`}`;
        }
        if (svc.healthy === true) {
          line += t("status.stack.healthy");
        } else if (svc.healthy === false) {
          line += t("status.stack.unhealthy");
        }
        section += `${line}\n`;
      }
      return section;
    }

    if (isPrivateChat) {
      const [projects, sessions] = await withTimeout(Promise.all([
        client.project.list(),
        listAllSessions(client),
      ]), 7000, "status overview");

      const projectCount = projects.length;
      const sessionCount = sessions.length;

      const healthLabel = t("status.health.healthy");
      let dmMessage = `📊 ${t("status.dm.title")}\n\n`;
      dmMessage += `${t("status.line.server", { server: server.name })}\n`;
      dmMessage += `${t("status.line.health", { health: healthLabel })}\n`;
      dmMessage += `${t("status.line.bot_version", { version: await getBotVersion() })}\n`;
      if (data.version) {
        dmMessage += `${t("status.line.version", { version: data.version })}\n`;
      }
      dmMessage += `${t("status.line.tts", { tts: isTtsEnabled() ? t("status.tts.on") : t("status.tts.off") })}\n`;

      if (processManager.isRunning()) {
        const uptime = processManager.getUptime();
        const uptimeStr = uptime ? Math.floor(uptime / 1000) : 0;
        dmMessage += `${t("status.line.managed_yes")}\n`;
        dmMessage += `${t("status.line.pid", { pid: processManager.getPID() ?? "-" })}\n`;
        dmMessage += `${t("status.line.uptime_sec", { seconds: uptimeStr })}\n`;
      } else {
        dmMessage += `${t("status.line.managed_no")}\n`;
      }

      dmMessage += `\n${t("status.global_overview")}\n`;
      dmMessage += `${t("status.global_projects", { count: projectCount })}\n`;
      dmMessage += `${t("status.global_sessions", { count: sessionCount })}\n\n`;
      dmMessage += formatStackSection();
      dmMessage += t("status.dm.hint");

      await ctx.reply(dmMessage, { reply_markup: createDmKeyboard() });
      return;
    }

    let message = `${t("status.header_running")}\n\n`;
    message += `${t("status.line.server", { server: server.name })}\n`;
    const healthLabel = t("status.health.healthy");
    message += `${t("status.line.health", { health: healthLabel })}\n`;
    message += `${t("status.line.bot_version", { version: await getBotVersion() })}\n`;
    if (data.version) {
      message += `${t("status.line.version", { version: data.version })}\n`;
    }
    message += `${t("status.line.tts", { tts: isTtsEnabled() ? t("status.tts.on") : t("status.tts.off") })}\n`;

    // Add process management information
    if (processManager.isRunning()) {
      const uptime = processManager.getUptime();
      const uptimeStr = uptime ? Math.floor(uptime / 1000) : 0;
      message += `${t("status.line.managed_yes")}\n`;
      message += `${t("status.line.pid", { pid: processManager.getPID() ?? "-" })}\n`;
      message += `${t("status.line.uptime_sec", { seconds: uptimeStr })}\n`;
    } else {
      message += `${t("status.line.managed_no")}\n`;
    }

    // Add agent information
    const currentAgent = await withTimeout(fetchCurrentAgent(scopeKey), 4000, "current agent").catch(
      (agentError) => {
        logger.warn("[StatusCommand] Failed to resolve current agent", agentError);
        return null;
      },
    );
    const agentDisplay = currentAgent
      ? getAgentDisplayName(currentAgent)
      : t("status.agent_not_set");
    message += `${t("status.line.mode", { mode: agentDisplay })}\n`;

    // Add model information
    const currentModel = fetchCurrentModel(scopeKey);
    const modelDisplay = formatModelForDisplay(currentModel.providerID, currentModel.modelID);
    message += `${t("status.line.model", { model: modelDisplay })}\n`;

    const currentProject = getCurrentProject(scopeKey);
    if (currentProject) {
      const projectName = currentProject.name || currentProject.worktree;
      message += `\n${t("status.project_selected", { project: projectName })}\n`;
    } else {
      message += `\n${t("status.project_not_selected")}\n`;
      message += t("status.project_hint");
    }

    const currentSession = getCurrentSession(scopeKey);
    if (currentSession) {
      message += `\n${t("status.session_selected", { title: currentSession.title })}\n`;
    } else {
      message += `\n${t("status.session_not_selected")}\n`;
      message += t("status.session_hint");
    }

    message += formatStackSection();

    if (ctx.chat) {
      if (usePinned && !pinnedMessageManager.isInitialized(scopeKey)) {
        pinnedMessageManager.initialize(ctx.api, ctx.chat.id, scopeKey, scope?.threadId ?? null);
      }
      if (usePinned && pinnedMessageManager.getContextLimit(scopeKey) === 0) {
        await pinnedMessageManager.refreshContextLimit(scopeKey);
      }
      keyboardManager.initialize(ctx.api, ctx.chat.id, scopeKey);
    }
    const contextInfo =
      (usePinned ? pinnedMessageManager.getContextInfo(scopeKey) : null) ??
      keyboardManager.getContextInfo(scopeKey);
    if (contextInfo) {
      keyboardManager.updateContext(contextInfo.tokensUsed, contextInfo.tokensLimit, scopeKey);
    } else if (usePinned && pinnedMessageManager.getContextLimit(scopeKey) > 0) {
      keyboardManager.updateContext(0, pinnedMessageManager.getContextLimit(scopeKey), scopeKey);
    }
    const keyboard = keyboardManager.getKeyboard(scopeKey);
    if (ctx.chat) {
      await ctx.reply(message, {
        reply_markup: keyboard,
        ...getThreadSendOptions(scope?.threadId ?? null),
      });
    } else {
      await ctx.reply(message, { reply_markup: keyboard });
    }
  } catch (error) {
    logger.error("[Bot] Error checking server status:", error);
    await ctx.reply(t("status.server_unavailable"));
  }
}
