import { InlineKeyboard, type CommandContext, type Context } from "grammy";
import { loadServerRegistry } from "../../server/registry.js";
import { resolveCurrentServerId, setCurrentServerId } from "../../server/scope.js";
import { getScopeFromKey, getScopeKeyFromContext, SCOPE_CONTEXT } from "../scope.js";

const CALLBACK_PREFIX = "server:select:";

function formatScopeLabel(scopeKey: string): string {
  const scope = getScopeFromKey(scopeKey);
  if (!scope) {
    return "global scope";
  }

  switch (scope.context) {
    case SCOPE_CONTEXT.DM:
      return "this DM";
    case SCOPE_CONTEXT.GROUP_GENERAL:
      return "this General topic";
    case SCOPE_CONTEXT.GROUP_TOPIC:
      return `this topic #${scope.threadId ?? "unknown"}`;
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
    text: `Current server: ${currentServer.name}\nScope: ${formatScopeLabel(scopeKey)}\n\nChoose an OpenCode server for this scope.`,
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

  setCurrentServerId(server.id, scopeKey);
  const { text, keyboard } = await renderServersMessage(scopeKey);

  await ctx.answerCallbackQuery({ text: `Server selected: ${server.name}` });
  await ctx.editMessageText(text, { reply_markup: keyboard });
  return true;
}
