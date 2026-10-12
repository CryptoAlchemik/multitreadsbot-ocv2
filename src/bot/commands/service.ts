import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import { formatServerLabel } from "../../server/labels.js";
import { serverManagementManager, type ServerServiceAction } from "../../server/management.js";
import {
  getRemoteServerAlias,
  isRemoteStackServer,
  remoteServerAvailabilityManager,
} from "../../server/availability.js";
import { requiresServerConfirmation } from "../../server/policy.js";
import { loadServerRegistry } from "../../server/registry.js";
import { resolveCurrentServerId } from "../../server/scope.js";
import type { ServerConfig } from "../../server/types.js";
import { fetchStackServices, resolveStackServiceId } from "../../service/stack-services.js";
import type { ServiceStatus } from "../../service/stack-status.js";
import { logger } from "../../utils/logger.js";
import { requestServerConfirmation } from "../handlers/server-confirmation.js";
import { getScopeFromContext, getScopeKeyFromContext } from "../scope.js";
import { editBotText } from "../utils/telegram-text.js";

type ServiceRequest = {
  readonly action: ServerServiceAction;
  readonly serviceName: string;
};

function parseServiceRequest(text: string): ServiceRequest | null {
  const [action, ...nameParts] = text.trim().split(/\s+/).slice(1);
  const serviceName = nameParts.join(" ");
  if ((action !== "start" && action !== "stop" && action !== "restart") || !serviceName) {
    return null;
  }
  return { action, serviceName };
}

async function loadServiceList(ctx: CommandContext<Context>, server: ServerConfig): Promise<ServiceStatus[]> {
  const scope = getScopeFromContext(ctx);
  try {
    return (
      await fetchStackServices(server, scope ? { chatId: scope.chatId, threadId: scope.threadId } : null)
    ).filter((service) => service.id !== "supervisor");
  } catch (error) {
    logger.warn(`[Bot] Could not load stack services for /service on ${server.id}:`, error);
    return [];
  }
}

function formatServiceList(services: readonly ServiceStatus[]): string {
  return services
    .map((service) => (service.name === service.id ? service.id : `${service.id} (${service.name})`))
    .join(", ");
}

async function resolveCurrentServer(ctx: CommandContext<Context>): Promise<ServerConfig> {
  const registry = await loadServerRegistry();
  const serverId = await resolveCurrentServerId(getScopeKeyFromContext(ctx), registry);
  return registry.getServer(serverId);
}

async function runServiceRequest(
  ctx: CommandContext<Context>,
  serverId: string,
  request: ServiceRequest,
): Promise<void> {
  const server = (await loadServerRegistry()).getServer(serverId);
  const statusMessage = await ctx.reply(
    `${t("service.running", { action: request.action, service: request.serviceName })}\n${formatServerLabel(server)}`,
  );
  const scope = getScopeFromContext(ctx);
  const availability = isRemoteStackServer(server) && scope
    ? await remoteServerAvailabilityManager.runService(server, request.action, request.serviceName, {
        chatId: scope.chatId,
        threadId: scope.threadId,
      })
    : {
        kind: "success" as const,
        result: await serverManagementManager.runService(server, request.action, request.serviceName),
      };

  if (availability.kind === "unavailable") {
    await editBotText({
      api: ctx.api,
      chatId: ctx.chat.id,
      messageId: statusMessage.message_id,
      text: t("server_unavailable.command_blocked", {
        server: server.name,
        alias: getRemoteServerAlias(server),
      }),
    });
    return;
  }

  const { result } = availability;
  const resultKey =
    request.action === "start"
      ? "service.result.started"
      : request.action === "stop"
        ? "service.result.stopped"
        : "service.result.restarted";
  await editBotText({
    api: ctx.api,
    chatId: ctx.chat.id,
    messageId: statusMessage.message_id,
    text: result.success
      ? `${t("service.success", {
          service: request.serviceName,
          result: t(resultKey),
        })}\n${formatServerLabel(server)}`
      : `${t("service.error", {
          action: request.action,
          service: request.serviceName,
          error: result.error ?? t("common.unknown_error"),
        })}\n${formatServerLabel(server)}`,
  });
}

export async function serviceCommand(ctx: CommandContext<Context>): Promise<void> {
  const parsed = parseServiceRequest(ctx.message?.text ?? "");
  if (!parsed) {
    try {
      const services = await loadServiceList(ctx, await resolveCurrentServer(ctx));
      await ctx.reply(
        services.length > 0
          ? t("service.usage_with_list", { services: formatServiceList(services) })
          : t("service.usage"),
      );
    } catch (error) {
      logger.warn("[Bot] Could not build /service usage list:", error);
      await ctx.reply(t("service.usage"));
    }
    return;
  }
  let request = parsed;
  try {
    const server = await resolveCurrentServer(ctx);
    const services = await loadServiceList(ctx, server);
    if (services.length > 0) {
      const serviceId = resolveStackServiceId(parsed.serviceName, services);
      if (!serviceId) {
        await ctx.reply(
          t("service.unknown", { service: parsed.serviceName, services: formatServiceList(services) }),
        );
        return;
      }
      request = { ...parsed, serviceName: serviceId };
    }
    if (requiresServerConfirmation(server, "service")) {
      await requestServerConfirmation(ctx, {
        server,
        action: "service",
        onConfirm: () => runServiceRequest(ctx, server.id, request),
      });
      return;
    }
    await runServiceRequest(ctx, server.id, request);
  } catch (error) {
    logger.error("[Bot] Error in /service command:", error);
    await ctx.reply(t("service.error", {
      action: request.action,
      service: request.serviceName,
      error: error instanceof Error ? error.message : String(error),
    }));
  }
}
