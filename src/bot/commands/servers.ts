import { InlineKeyboard, type CommandContext, type Context } from "grammy";
import { loadServerRegistry } from "../../server/registry.js";
import { clearProject } from "../../settings/manager.js";
import { clearSession } from "../../session/manager.js";
import { resolveCurrentServerId, setCurrentServerId } from "../../server/scope.js";
import { t } from "../../i18n/index.js";
import { getScopeFromContext, getScopeFromKey, getScopeKeyFromContext, SCOPE_CONTEXT } from "../scope.js";

const CALLBACK_PREFIX = "server:select:";

function formatScopeLabel(scopeKey: string): string {
  const scope = getScopeFromKey(scopeKey);
  if (!scope) {
    return t("servers.scope.global");
  }

  switch (scope.context) {
    case SCOPE_CONTEXT.DM:
      return t("servers.scope.dm");
    case SCOPE_CONTEXT.GROUP_GENERAL:
      return t("servers.scope.general");
    case SCOPE_CONTEXT.GROUP_TOPIC:
      return t("servers.scope.topic", { thread: scope.threadId ?? "unknown" });
  }
}

async function renderServersMessage(scopeKey: string): Promise<{
  text: string;
  keyboard: InlineKeyboard;
}> {
  const registry = await loadServerRegistry();
  const currentServerId = await resolveCurrentServerId(scopeKey, registry);
  const currentServer = registry.getServer(currentServerId);
  const keyboard = new InlineKeyboard();

  for (const server of registry.getEnabledServers()) {
    const prefix = server.id === currentServerId ? "*" : " ";
    keyboard.text(`${prefix} ${server.name}`, `${CALLBACK_PREFIX}${server.id}`).row();
  }

  return {
    text: t("servers.message", {
      server: currentServer.name,
      scope: formatScopeLabel(scopeKey),
    }),
    keyboard,
  };
}

export async function serversCommand(ctx: CommandContext<Context>): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const { text, keyboard } = await renderServersMessage(scopeKey);
  await ctx.reply(text, { reply_markup: keyboard });
}

export async function handleServersCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  const serverId = data.slice(CALLBACK_PREFIX.length);
  const registry = await loadServerRegistry();
  const server = registry.getServer(serverId);
  const scopeKey = getScopeKeyFromContext(ctx);
  const scope = getScopeFromContext(ctx);
  const currentServerId = await resolveCurrentServerId(scopeKey, registry);

  setCurrentServerId(server.id, scopeKey);
  if (scope?.context === SCOPE_CONTEXT.GROUP_GENERAL && currentServerId !== server.id) {
    clearProject(scopeKey);
    clearSession(scopeKey);
  }
  const { text, keyboard } = await renderServersMessage(scopeKey);

  await ctx.answerCallbackQuery({ text: t("servers.selected_callback", { name: server.name }) });
  await ctx.editMessageText(text, { reply_markup: keyboard });
  return true;
}
