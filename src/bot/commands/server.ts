import { InlineKeyboard, type CommandContext, type Context } from "grammy";
import { t } from "../../i18n/index.js";
import { interactionManager } from "../../interaction/manager.js";
import { parseServerIp } from "../../server/onboarding/derive.js";
import { addServer } from "../../server/onboarding/service.js";
import type { RemoteBotMode } from "../../server/onboarding/types.js";
import { findSshAlias } from "../../server/onboarding/ssh-config.js";
import { loadServerRegistry } from "../../server/registry.js";
import { clearServerUnavailable, getServerAvailability } from "../../settings/manager.js";
import { getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";
import { sendRestoreSelectionMenu, handleRestoreSelectionCallback } from "./server-onboarding-menu.js";
import { createProgressThrottler } from "../utils/progress-throttler.js";

const SERVER_ONBOARDING_FLOW = "server_onboarding";
type ServerOnboardingStage = "alias_or_ip" | "ip_prompt" | "key_path" | "restore_selection" | "remote_bot_mode" | "remote_bot_token_env" | "unavailable_recovery";
const RECOVERY_PREFIX = "server:recover:";

function getCommandArgument(ctx: CommandContext<Context>): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}

function getStage(value: unknown): ServerOnboardingStage {
  if (value === "ip_prompt" || value === "key_path" || value === "restore_selection" || value === "remote_bot_mode" || value === "remote_bot_token_env" || value === "unavailable_recovery") {
    return value;
  }
  return "alias_or_ip";
}

async function runOnboarding(
  ctx: Context,
  params: {
    readonly ip?: string;
    readonly alias?: string;
    readonly sshKeyPath?: string;
    readonly restoreSelectionPath?: string;
    readonly useGit?: boolean;
    readonly remoteBotMode?: RemoteBotMode;
    readonly remoteBotTokenEnv?: string;
    readonly allowUpdate?: boolean;
  },
): Promise<void> {
  const target = params.alias ?? params.ip ?? "server";
  const origin = getScopeFromContext(ctx);
  if (!origin) {
    return;
  }
  const threadOptions = getThreadSendOptions(origin.threadId);
  await ctx.api.sendMessage(origin.chatId, t("server_onboarding.running", { target }), threadOptions);

  const throttler = createProgressThrottler(async (previewText, logFile) => {
    if (logFile) {
      await ctx.api.sendDocument(origin.chatId, logFile, {
        caption: previewText,
        parse_mode: "Markdown",
        ...threadOptions,
      }).catch(async () => {
        await ctx.api.sendMessage(origin.chatId, previewText, {
          parse_mode: "Markdown",
          ...threadOptions,
        }).catch(() => {});
      });
    } else {
      await ctx.api.sendMessage(origin.chatId, previewText, {
        parse_mode: "Markdown",
        ...threadOptions,
      }).catch(() => {});
    }
  }, 60_000);

  const result = await addServer(
    {
      ip: params.ip,
      alias: params.alias,
      sshKeyPath: params.sshKeyPath,
      restoreSelectionPath: params.restoreSelectionPath,
      useGit: params.useGit,
      remoteBotMode: params.remoteBotMode,
      remoteBotTokenEnv: params.remoteBotTokenEnv,
      allowUpdate: params.allowUpdate,
    },
    {
      onProgress: async (event) => {
        await throttler.push(event.message);
      },
    },
  );

  await throttler.flush();

  if (!result.success) {
    await ctx.api.sendMessage(
      origin.chatId,
      t("server_onboarding.error", { stage: result.stage, error: result.error }),
      threadOptions,
    );
    return;
  }

  await ctx.api.sendMessage(
    origin.chatId,
    t("server_onboarding.success", {
      name: result.server.name,
      id: result.server.id,
      passwordEnv: result.passwordEnv,
    }),
    threadOptions,
  );
}

export async function serverCommand(ctx: CommandContext<Context>): Promise<void> {
  const arg = getCommandArgument(ctx);
  const scopeKey = getScopeKeyFromContext(ctx);

  if (!arg) {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "text",
        allowedCommands: ["/help", "/status", "/abort"],
        metadata: { flow: SERVER_ONBOARDING_FLOW, stage: "alias_or_ip" },
      },
      scopeKey,
    );
    await ctx.reply(t("server_onboarding.usage"));
    return;
  }

  const directIp = parseServerIp(arg);
  if (directIp) {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "text",
        allowedCommands: ["/help", "/status", "/abort"],
        metadata: { flow: SERVER_ONBOARDING_FLOW, stage: "key_path", ip: directIp },
      },
      scopeKey,
    );
    await ctx.reply(t("server_onboarding.ask_key", { ip: directIp }));
    return;
  }

  const registry = await loadServerRegistry();
  const existing = registry.getServers().find(
    (server) => server.management.mode === "stack" && server.management.sshAlias === arg,
  );
  if (existing && getServerAvailability(existing.id)) {
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        allowedCommands: ["/help", "/status", "/abort"],
        metadata: { flow: SERVER_ONBOARDING_FLOW, stage: "unavailable_recovery", alias: arg, serverId: existing.id },
      },
      scopeKey,
    );
    const keyboard = new InlineKeyboard()
      .text(t("server_recovery.saved"), `${RECOVERY_PREFIX}${existing.id}:saved`)
      .row()
      .text(t("server_recovery.onboard"), `${RECOVERY_PREFIX}${existing.id}:onboard`);
    await ctx.reply(t("server_recovery.choose", { alias: arg }), { reply_markup: keyboard });
    return;
  }

  const aliasDetails = await findSshAlias(arg);
  if (aliasDetails.found && aliasDetails.hostName && aliasDetails.identityFile) {
    await ctx.reply(t("server_onboarding.alias_found", { alias: arg, ip: aliasDetails.hostName }));
    interactionManager.start(
      {
        kind: "custom",
        expectedInput: "callback",
        allowedCommands: ["/help", "/status", "/abort"],
        metadata: { flow: SERVER_ONBOARDING_FLOW, stage: "restore_selection", alias: arg },
      },
      scopeKey,
    );
    await sendRestoreSelectionMenu(ctx, scopeKey, arg);
    return;
  }

  interactionManager.start(
    {
      kind: "custom",
      expectedInput: "text",
      allowedCommands: ["/help", "/status", "/abort"],
      metadata: { flow: SERVER_ONBOARDING_FLOW, stage: "ip_prompt", alias: arg },
    },
    scopeKey,
  );
  await ctx.reply(t("server_onboarding.ask_ip", { alias: arg }));
}

export async function handleServerOnboardingCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (data?.startsWith(RECOVERY_PREFIX)) {
    const scopeKey = getScopeKeyFromContext(ctx);
    const state = interactionManager.getSnapshot(scopeKey);
    if (state?.metadata.flow !== SERVER_ONBOARDING_FLOW || state.metadata.stage !== "unavailable_recovery") {
      await ctx.answerCallbackQuery({ text: t("server_onboarding.inactive_callback"), show_alert: true });
      return true;
    }
    const [serverId, action] = data.slice(RECOVERY_PREFIX.length).split(":");
    if (serverId !== state.metadata.serverId || (action !== "saved" && action !== "onboard")) {
      await ctx.answerCallbackQuery({ text: t("server_onboarding.inactive_callback"), show_alert: true });
      return true;
    }
    await ctx.answerCallbackQuery();
    if (action === "saved") {
      clearServerUnavailable(serverId);
      interactionManager.clear("server_recovery_saved", scopeKey);
      await ctx.editMessageText(t("server_recovery.saved_success", { alias: String(state.metadata.alias) }));
      return true;
    }
    interactionManager.transition(
      { metadata: { ...state.metadata, stage: "restore_selection", allowUpdate: true } },
      scopeKey,
    );
    await sendRestoreSelectionMenu(ctx, scopeKey, String(state.metadata.alias));
    return true;
  }
  return handleRestoreSelectionCallback(ctx, runOnboarding);
}

export async function handleServerOnboardingText(ctx: Context): Promise<boolean> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const state = interactionManager.getSnapshot(scopeKey);
  if (state?.metadata.flow !== SERVER_ONBOARDING_FLOW) {
    return false;
  }

  const text = ctx.message?.text?.trim();
  if (!text) {
    await ctx.reply(t("server_onboarding.input_required"));
    return true;
  }

  const stage = getStage(state.metadata.stage);

  if (stage === "alias_or_ip") {
    const directIp = parseServerIp(text);
    if (directIp) {
      interactionManager.transition(
        {
          metadata: {
            ...state.metadata,
            stage: "key_path",
            ip: directIp,
          },
        },
        scopeKey,
      );
      await ctx.reply(t("server_onboarding.ask_key", { ip: directIp }));
      return true;
    }

    const aliasDetails = await findSshAlias(text);
    if (aliasDetails.found && aliasDetails.hostName && aliasDetails.identityFile) {
      await ctx.reply(t("server_onboarding.alias_found", { alias: text, ip: aliasDetails.hostName }));
      interactionManager.transition(
        {
          expectedInput: "callback",
          metadata: {
            ...state.metadata,
            stage: "restore_selection",
            alias: text,
          },
        },
        scopeKey,
      );
      await sendRestoreSelectionMenu(ctx, scopeKey, text);
      return true;
    }

    interactionManager.transition(
      {
        metadata: {
          ...state.metadata,
          stage: "ip_prompt",
          alias: text,
        },
      },
      scopeKey,
    );
    await ctx.reply(t("server_onboarding.ask_ip", { alias: text }));
    return true;
  }

  if (stage === "ip_prompt") {
    const ip = parseServerIp(text);
    if (!ip) {
      await ctx.reply(t("server_onboarding.invalid_ip", { ip: text }));
      return true;
    }

    interactionManager.transition(
      {
        metadata: {
          ...state.metadata,
          stage: "key_path",
          ip,
        },
      },
      scopeKey,
    );
    await ctx.reply(t("server_onboarding.ask_key", { ip }));
    return true;
  }

  if (stage === "key_path") {
    const ip = typeof state.metadata.ip === "string" ? state.metadata.ip : undefined;
    const alias = typeof state.metadata.alias === "string" ? state.metadata.alias : undefined;

    interactionManager.transition(
      {
        expectedInput: "callback",
        metadata: {
          ...state.metadata,
          stage: "restore_selection",
          sshKeyPath: text,
        },
      },
      scopeKey,
    );
    await sendRestoreSelectionMenu(ctx, scopeKey, alias ?? ip ?? "server");
    return true;
  }

  if (stage === "remote_bot_token_env") {
    const ip = typeof state.metadata.ip === "string" ? state.metadata.ip : undefined;
    const alias = typeof state.metadata.alias === "string" ? state.metadata.alias : undefined;
    const sshKeyPath = typeof state.metadata.sshKeyPath === "string" ? state.metadata.sshKeyPath : undefined;
    const restoreSelectionPath = typeof state.metadata.restoreSelectionPath === "string" ? state.metadata.restoreSelectionPath : undefined;
    const useGit = Boolean(state.metadata.useGit);

    interactionManager.clear("server_onboarding_completed", scopeKey);
    await runOnboarding(ctx, {
      ip,
      alias,
      sshKeyPath,
      restoreSelectionPath,
      useGit,
      remoteBotMode: "new-token",
      remoteBotTokenEnv: text,
    });
    return true;
  }

  return false;
}
