import { createHash } from "node:crypto";
import { Context, InlineKeyboard } from "grammy";
import { getModelSelectionLists } from "../../model/manager.js";
import type { FavoriteModel, ModelInfo, ModelSelectionLists } from "../../model/types.js";
import { buildModelSelectionMenu } from "./model.js";
import {
  ORCHESTRATION_PERMISSION_CATEGORIES,
  getOrchestrationSettings,
  getSessionModelProfileOverride,
  setSessionModelProfileOverride,
  type SessionModelProfileOverride,
  setOrchestrationSettings,
  type OrchestrationPermissionCategory,
  type OrchestrationPermissionEffect,
  type OrchestrationPermissionMode,
  type OrchestrationSettings,
} from "../../settings/manager.js";
import { getCurrentSession } from "../../session/manager.js";
import { getClientForServer } from "../../server/client-scope.js";
import {
  formatSubagentModelReference,
  resolveCustomPermissions,
  syncSessionOrchestration,
} from "../../orchestration/manager.js";
import { keyboardManager } from "../../keyboard/manager.js";
import { createMainKeyboard, getMainKeyboardOptionsForScope } from "../utils/keyboard.js";
import { getStoredAgent } from "../../agent/manager.js";
import { getStoredModel } from "../../model/manager.js";
import { formatVariantForButton } from "../../variant/manager.js";
import {
  appendInlineMenuCancelButton,
  clearActiveInlineMenu,
  ensureActiveInlineMenu,
  replyWithInlineMenu,
} from "./inline-menu.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";
import type { I18nKey } from "../../i18n/en.js";
import { getScopeFromContext, getScopeKeyFromContext, getThreadSendOptions } from "../scope.js";

const CALLBACK_PREFIX = "orch:";
const CALLBACK = {
  ENABLE: "orch:enable",
  DISABLE: "orch:disable",
  MODEL_DEFAULT: "orch:m:default",
  MODEL_PREFIX: "orch:m:",
  PERMISSION_PREFIX: "orch:p:",
  CUSTOM_TOGGLE_PREFIX: "orch:c:",
  CUSTOM_DONE: "orch:c:done",
  GOAL_PREFIX: "orch:g:",
  SECTION_PREFIX: "orch:s:",
} as const;

const SECTION_FAVORITES = "fav";
const SECTION_RECENT = "recent";
const SECTION_PROVIDER_PREFIX = "p";
const SECTION_BACK = "back";

const EFFECT_CYCLE: readonly OrchestrationPermissionEffect[] = ["allow", "ask", "deny"];
const EFFECT_ICON: Record<OrchestrationPermissionEffect, string> = {
  allow: "✅",
  ask: "❓",
  deny: "🚫",
};
const PERMISSION_MODES: readonly OrchestrationPermissionMode[] = ["ask", "allow_all", "custom"];

interface OrchestrationDraft {
  lists: ModelSelectionLists;
  models: FavoriteModel[];
  subagentModel?: ModelInfo;
  permissionMode?: OrchestrationPermissionMode;
  customPermissions: Record<OrchestrationPermissionCategory, OrchestrationPermissionEffect>;
}

const draftsByScope = new Map<string, OrchestrationDraft>();

function getCategoryLabel(category: OrchestrationPermissionCategory): string {
  return t(`orchestration.category.${category}` as I18nKey);
}

function getEffectLabel(effect: OrchestrationPermissionEffect): string {
  return `${EFFECT_ICON[effect]} ${t(`orchestration.effect.${effect}` as I18nKey)}`;
}

function getModeLabel(mode: OrchestrationPermissionMode): string {
  return t(`orchestration.mode.${mode}` as I18nKey);
}

function formatModelLabel(model: ModelInfo | undefined): string {
  return model ? formatSubagentModelReference(model) : t("orchestration.model.session_default");
}

export function formatOrchestrationSummary(settings: OrchestrationSettings): string {
  const lines = [
    t("orchestration.summary.model", { model: formatModelLabel(settings.subagentModel) }),
    t("orchestration.summary.permissions", { mode: getModeLabel(settings.permissionMode) }),
    t("orchestration.summary.goal_flow", {
      state: t(settings.goalFlow === false ? "orchestration.goal.off" : "orchestration.goal.on"),
    }),
  ];

  if (settings.permissionMode === "custom") {
    const effects = resolveCustomPermissions(settings);
    for (const category of ORCHESTRATION_PERMISSION_CATEGORIES) {
      lines.push(`  • ${getCategoryLabel(category)}: ${getEffectLabel(effects[category])}`);
    }
  }

  return lines.join("\n");
}

function buildStatusMenu(settings: OrchestrationSettings | undefined): {
  text: string;
  keyboard: InlineKeyboard;
} {
  const keyboard = new InlineKeyboard();
  if (settings?.enabled) {
    keyboard
      .text(t("orchestration.button.reconfigure"), CALLBACK.ENABLE)
      .row()
      .text(t("orchestration.button.disable"), CALLBACK.DISABLE)
      .row();
    return {
      text: `${t("orchestration.status.enabled")}\n\n${formatOrchestrationSummary(settings)}`,
      keyboard,
    };
  }

  keyboard.text(t("orchestration.button.enable"), CALLBACK.ENABLE).row();
  return { text: t("orchestration.status.disabled"), keyboard };
}

function getProviders(draft: OrchestrationDraft): string[] {
  return [...new Set(draft.models.map((model) => model.providerID))].sort();
}

function buildModelStep(draft: OrchestrationDraft, currentModel?: ModelInfo): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const defaultLabel = t("orchestration.model.session_default");
  keyboard.text(currentModel ? defaultLabel : `✅ ${defaultLabel}`, CALLBACK.MODEL_DEFAULT).row();

  if (draft.lists.favorites.length > 0) {
    keyboard
      .text(
        t("orchestration.section.favorites", { count: draft.lists.favorites.length }),
        `${CALLBACK.SECTION_PREFIX}${SECTION_FAVORITES}`,
      )
      .row();
  }
  if (draft.lists.recent.length > 0) {
    keyboard
      .text(
        t("orchestration.section.recent", { count: draft.lists.recent.length }),
        `${CALLBACK.SECTION_PREFIX}${SECTION_RECENT}`,
      )
      .row();
  }
  getProviders(draft).forEach((provider, index) => {
    const count = draft.models.filter((model) => model.providerID === provider).length;
    keyboard
      .text(
        t("orchestration.section.provider", { provider, count }),
        `${CALLBACK.SECTION_PREFIX}${SECTION_PROVIDER_PREFIX}${index}`,
      )
      .row();
  });

  return keyboard;
}

function getSectionLists(
  draft: OrchestrationDraft,
  section: string,
): { title: string; lists: ModelSelectionLists } | undefined {
  const { favorites, recent, available } = draft.lists;
  if (section === SECTION_FAVORITES) {
    return {
      title: t("orchestration.section.favorites", { count: favorites.length }),
      lists: { favorites, recent: [], available: [] },
    };
  }
  if (section === SECTION_RECENT) {
    return {
      title: t("orchestration.section.recent", { count: recent.length }),
      lists: { favorites: [], recent, available: [] },
    };
  }
  if (!section.startsWith(SECTION_PROVIDER_PREFIX)) {
    return undefined;
  }

  const provider = getProviders(draft)[Number(section.slice(SECTION_PROVIDER_PREFIX.length))];
  if (provider === undefined) {
    return undefined;
  }
  const ofProvider = (models: FavoriteModel[]): FavoriteModel[] =>
    models.filter((model) => model.providerID === provider);
  const lists = {
    favorites: ofProvider(favorites),
    recent: ofProvider(recent),
    available: ofProvider(available),
  };
  return {
    title: t("orchestration.section.provider", {
      provider,
      count: lists.favorites.length + lists.recent.length + lists.available.length,
    }),
    lists,
  };
}

async function buildSectionStep(
  draft: OrchestrationDraft,
  lists: ModelSelectionLists,
  currentModel?: ModelInfo,
): Promise<InlineKeyboard> {
  const indexByKey = new Map(
    draft.models.map((model, index) => [`${model.providerID}/${model.modelID}`, index]),
  );
  const keyboard = await buildModelSelectionMenu(currentModel, lists, {
    withSearch: false,
    callbackData: (model) =>
      `${CALLBACK.MODEL_PREFIX}${indexByKey.get(`${model.providerID}/${model.modelID}`)}`,
  });
  keyboard.text(t("orchestration.button.back"), `${CALLBACK.SECTION_PREFIX}${SECTION_BACK}`).row();
  return keyboard;
}

function buildPermissionStep(currentMode?: OrchestrationPermissionMode): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const mode of PERMISSION_MODES) {
    const label = getModeLabel(mode);
    keyboard
      .text(mode === currentMode ? `✅ ${label}` : label, `${CALLBACK.PERMISSION_PREFIX}${mode}`)
      .row();
  }
  return keyboard;
}

function buildGoalStep(currentGoalFlow: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const on = t("orchestration.goal.on");
  const off = t("orchestration.goal.off");
  keyboard
    .text(currentGoalFlow ? `✅ ${on}` : on, `${CALLBACK.GOAL_PREFIX}on`)
    .row()
    .text(currentGoalFlow ? off : `✅ ${off}`, `${CALLBACK.GOAL_PREFIX}off`)
    .row();
  return keyboard;
}

function buildCustomStep(draft: OrchestrationDraft): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const category of ORCHESTRATION_PERMISSION_CATEGORIES) {
    keyboard
      .text(
        `${getCategoryLabel(category)}: ${getEffectLabel(draft.customPermissions[category])}`,
        `${CALLBACK.CUSTOM_TOGGLE_PREFIX}${category}`,
      )
      .row();
  }
  keyboard.text(t("orchestration.button.done"), CALLBACK.CUSTOM_DONE).row();
  return keyboard;
}

async function editMenu(ctx: Context, text: string, keyboard: InlineKeyboard): Promise<void> {
  await ctx.editMessageText(text, {
    reply_markup: appendInlineMenuCancelButton(keyboard, "orchestration"),
  });
}

function dedupeModels(models: FavoriteModel[]): FavoriteModel[] {
  const seen = new Set<string>();
  return models.filter((model) => {
    const key = `${model.providerID}/${model.modelID}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isSessionProfileOverride(value: string): value is SessionModelProfileOverride {
  return value === "claude-primary" || value === "balanced" || value === "economy";
}

// Stable 16-hex token for a (server, session) pair. Keeps profile callback_data within Telegram's 64-byte limit.
export function profileSessionToken(session: { serverId?: string; id: string }): string {
  return createHash("sha256").update(`${session.serverId ?? "default"}\0${session.id}`).digest("hex").slice(0, 16);
}

export async function showOrchestrationMenu(ctx: Context): Promise<void> {
  const scopeKey = getScopeKeyFromContext(ctx);
  const { text, keyboard } = buildStatusMenu(getOrchestrationSettings(scopeKey));
  const session = getCurrentSession(scopeKey);
  if (session) keyboard.row().text(t("orchestration.button.profile"), `${CALLBACK_PREFIX}profile:open:${profileSessionToken(session)}`);
  await replyWithInlineMenu(ctx, { menuKind: "orchestration", text, keyboard });
}

async function applyToCurrentSession(
  scopeKey: string,
  settings: OrchestrationSettings,
): Promise<boolean> {
  const session = getCurrentSession(scopeKey);
  if (!session) {
    return true;
  }

  try {
    const serverId = session.serverId ?? "default";
    const { client } = await getClientForServer(serverId);
    await syncSessionOrchestration(client, serverId, session.id, settings, { force: true });
    return true;
  } catch (error) {
    logger.error(
      `[Orchestration] Failed to apply settings to session=${session.id}, scope=${scopeKey}`,
      error,
    );
    return false;
  }
}

function buildScopeKeyboard(scopeKey: string) {
  const currentModel = getStoredModel(scopeKey);
  return createMainKeyboard(
    keyboardManager.getState(scopeKey)?.currentAgent ?? getStoredAgent(scopeKey),
    currentModel,
    keyboardManager.getContextInfo(scopeKey) ?? undefined,
    keyboardManager.getState(scopeKey)?.variantName ??
      formatVariantForButton(currentModel.variant || "default"),
    getMainKeyboardOptionsForScope(scopeKey),
  );
}

async function finalize(
  ctx: Context,
  scopeKey: string,
  settings: OrchestrationSettings,
): Promise<void> {
  setOrchestrationSettings(settings, scopeKey);
  draftsByScope.delete(scopeKey);
  clearActiveInlineMenu("orchestration_saved", scopeKey);

  const applied = await applyToCurrentSession(scopeKey, settings);
  const header = settings.enabled
    ? t("orchestration.saved.enabled")
    : t("orchestration.saved.disabled");
  const body = settings.enabled ? `\n\n${formatOrchestrationSummary(settings)}` : "";
  const hasSession = getCurrentSession(scopeKey) !== null;
  const footer = !applied
    ? `\n\n${t("orchestration.saved.apply_failed")}`
    : hasSession
      ? ""
      : `\n\n${t("orchestration.saved.next_session")}`;

  await ctx.answerCallbackQuery();
  await ctx.deleteMessage().catch(() => {});
  await ctx.reply(`${header}${body}${footer}`, {
    reply_markup: buildScopeKeyboard(scopeKey),
    ...getThreadSendOptions(getScopeFromContext(ctx)?.threadId ?? null),
  });
}

function createDraft(scopeKey: string, lists: ModelSelectionLists): OrchestrationDraft {
  const existing = getOrchestrationSettings(scopeKey);
  const draft: OrchestrationDraft = {
    lists,
    models: dedupeModels([...lists.favorites, ...lists.recent, ...lists.available]),
    subagentModel: existing?.subagentModel,
    permissionMode: existing?.permissionMode,
    customPermissions: resolveCustomPermissions(existing ?? {}),
  };
  draftsByScope.set(scopeKey, draft);
  return draft;
}

async function showGoalStep(
  ctx: Context,
  existing: OrchestrationSettings | undefined,
): Promise<void> {
  await ctx.answerCallbackQuery();
  await editMenu(ctx, t("orchestration.step.goal"), buildGoalStep(existing?.goalFlow !== false));
}

export async function handleOrchestrationCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !data.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  if (!(await ensureActiveInlineMenu(ctx, "orchestration"))) {
    return true;
  }

  const scopeKey = getScopeKeyFromContext(ctx);
  const existing = getOrchestrationSettings(scopeKey);

  try {
    const profileAction = /^orch:profile:(open|set|reset):(?:([a-z-]+):)?([0-9a-f]{16})$/.exec(data);
    if (profileAction) {
      const [, action, profileArg, token] = profileAction;
      const session = getCurrentSession(scopeKey);
      if (!session || profileSessionToken(session) !== token) {
        await ctx.answerCallbackQuery({ text: t("orchestration.profile.stale") });
        return true;
      }
      const serverId = session.serverId ?? "default";
      const sessionId = session.id;
      if (action === "open") {
        const selected = await getSessionModelProfileOverride(serverId, sessionId);
        const keyboard = new InlineKeyboard()
          .text(`${selected === "claude-primary" ? "✅ " : ""}1 claude-primary`, `orch:profile:set:claude-primary:${token}`)
          .row().text(`${selected === "balanced" ? "✅ " : ""}2 balanced`, `orch:profile:set:balanced:${token}`)
          .row().text(`${selected === "economy" ? "✅ " : ""}3 economy`, `orch:profile:set:economy:${token}`)
          .row().text(t("orchestration.profile.inherit"), `orch:profile:reset:${token}`);
        await ctx.answerCallbackQuery();
        await editMenu(ctx, t("orchestration.profile.current", { profile: selected ?? t("orchestration.profile.inherit") }), keyboard);
        return true;
      }
      const profile = action === "reset" ? undefined : profileArg;
      if (profile !== undefined && !isSessionProfileOverride(profile)) {
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
        return true;
      }
      await setSessionModelProfileOverride(serverId, sessionId, profile);
      await ctx.answerCallbackQuery({ text: t("orchestration.profile.saved", { profile: profile ?? t("orchestration.profile.inherit") }) });
      return true;
    }
    if (data === CALLBACK.DISABLE) {
      await finalize(ctx, scopeKey, {
        ...(existing ?? { permissionMode: "ask" }),
        enabled: false,
      });
      return true;
    }

    if (data === CALLBACK.ENABLE) {
      const draft = createDraft(scopeKey, await getModelSelectionLists(scopeKey));
      await ctx.answerCallbackQuery();
      await editMenu(
        ctx,
        t("orchestration.step.model"),
        buildModelStep(draft, draft.subagentModel),
      );
      return true;
    }

    const draft = draftsByScope.get(scopeKey);
    if (!draft) {
      await ctx.answerCallbackQuery({ text: t("inline.inactive_callback"), show_alert: true });
      return true;
    }

    if (data.startsWith(CALLBACK.SECTION_PREFIX)) {
      const section = data.slice(CALLBACK.SECTION_PREFIX.length);
      await ctx.answerCallbackQuery();
      if (section === SECTION_BACK) {
        await editMenu(
          ctx,
          t("orchestration.step.model"),
          buildModelStep(draft, draft.subagentModel),
        );
        return true;
      }

      const sectionLists = getSectionLists(draft, section);
      if (!sectionLists) {
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
        return true;
      }
      await editMenu(
        ctx,
        t("orchestration.step.model_section", { section: sectionLists.title }),
        await buildSectionStep(draft, sectionLists.lists, draft.subagentModel),
      );
      return true;
    }

    if (data.startsWith(CALLBACK.MODEL_PREFIX)) {
      if (data === CALLBACK.MODEL_DEFAULT) {
        draft.subagentModel = undefined;
      } else {
        const model = draft.models[Number(data.slice(CALLBACK.MODEL_PREFIX.length))];
        if (!model) {
          await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
          return true;
        }
        draft.subagentModel = { providerID: model.providerID, modelID: model.modelID };
      }
      await ctx.answerCallbackQuery();
      await editMenu(
        ctx,
        `${t("orchestration.summary.model", { model: formatModelLabel(draft.subagentModel) })}\n\n${t("orchestration.step.permissions")}`,
        buildPermissionStep(existing?.permissionMode),
      );
      return true;
    }

    if (data.startsWith(CALLBACK.PERMISSION_PREFIX)) {
      const mode = data.slice(CALLBACK.PERMISSION_PREFIX.length) as OrchestrationPermissionMode;
      if (!PERMISSION_MODES.includes(mode)) {
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
        return true;
      }
      if (mode === "custom") {
        await ctx.answerCallbackQuery();
        await editMenu(ctx, t("orchestration.step.custom"), buildCustomStep(draft));
        return true;
      }
      draft.permissionMode = mode;
      await showGoalStep(ctx, existing);
      return true;
    }

    if (data === CALLBACK.CUSTOM_DONE) {
      draft.permissionMode = "custom";
      await showGoalStep(ctx, existing);
      return true;
    }

    if (data.startsWith(CALLBACK.GOAL_PREFIX)) {
      const choice = data.slice(CALLBACK.GOAL_PREFIX.length);
      if (choice !== "on" && choice !== "off") {
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
        return true;
      }
      await finalize(ctx, scopeKey, {
        enabled: true,
        ...(draft.subagentModel ? { subagentModel: draft.subagentModel } : {}),
        permissionMode: draft.permissionMode ?? "ask",
        customPermissions: draft.customPermissions,
        goalFlow: choice === "on",
      });
      return true;
    }

    if (data.startsWith(CALLBACK.CUSTOM_TOGGLE_PREFIX)) {
      const category = data.slice(
        CALLBACK.CUSTOM_TOGGLE_PREFIX.length,
      ) as OrchestrationPermissionCategory;
      if (!ORCHESTRATION_PERMISSION_CATEGORIES.includes(category)) {
        await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
        return true;
      }
      const current = draft.customPermissions[category];
      const next = EFFECT_CYCLE[(EFFECT_CYCLE.indexOf(current) + 1) % EFFECT_CYCLE.length];
      draft.customPermissions[category] = next;
      await ctx.answerCallbackQuery({
        text: `${getCategoryLabel(category)}: ${getEffectLabel(next)}`,
      });
      await editMenu(ctx, t("orchestration.step.custom"), buildCustomStep(draft));
      return true;
    }

    await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
    return true;
  } catch (error) {
    logger.error(`[Orchestration] Callback failed: data=${data}, scope=${scopeKey}`, error);
    draftsByScope.delete(scopeKey);
    clearActiveInlineMenu("orchestration_error", scopeKey);
    await ctx.answerCallbackQuery({ text: t("orchestration.error") }).catch(() => {});
    return true;
  }
}

export function __resetOrchestrationDraftsForTests(): void {
  draftsByScope.clear();
}
