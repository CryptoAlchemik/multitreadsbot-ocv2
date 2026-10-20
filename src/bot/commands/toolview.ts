import { CommandContext, Context, InlineKeyboard } from "grammy";
import { t } from "../../i18n/index.js";
import {
  DEFAULT_TOOL_OUTPUT_MODE,
  TOOL_OUTPUT_MODES,
  getCurrentProject,
  getProjectToolOutputMode,
  getScopeToolOutputMode,
  setProjectToolOutputMode,
  setToolOutputMode,
  type ToolOutputMode,
} from "../../settings/manager.js";
import {
  SCOPE_CONTEXT,
  getScopeFromContext,
  getScopeKeyFromContext,
  getThreadSendOptions,
} from "../scope.js";

const CALLBACK_PREFIX = "toolview:";
const INHERIT = "inherit";

type Choice = ToolOutputMode | typeof INHERIT;

interface Target {
  scopeKey: string;
  // Set when the command runs in General: the mode applies to the whole current project.
  project: { serverId: string | undefined; worktree: string } | null;
}

function isChoice(value: string | undefined): value is Choice {
  return value === INHERIT || TOOL_OUTPUT_MODES.some((mode) => mode === value);
}

function resolveTarget(ctx: Context): Target {
  const scopeKey = getScopeKeyFromContext(ctx);
  if (getScopeFromContext(ctx)?.context === SCOPE_CONTEXT.GROUP_GENERAL) {
    const project = getCurrentProject(scopeKey);
    if (project) {
      return { scopeKey, project: { serverId: project.serverId, worktree: project.worktree } };
    }
  }

  return { scopeKey, project: null };
}

function getExplicitMode(target: Target): ToolOutputMode | undefined {
  return target.project
    ? getProjectToolOutputMode(target.project.serverId, target.project.worktree)
    : getScopeToolOutputMode(target.scopeKey);
}

function getInheritedMode(target: Target): ToolOutputMode {
  if (target.project) {
    return DEFAULT_TOOL_OUTPUT_MODE;
  }

  const project = getCurrentProject(target.scopeKey);
  return (
    (project ? getProjectToolOutputMode(project.serverId, project.worktree) : undefined) ??
    DEFAULT_TOOL_OUTPUT_MODE
  );
}

function buildMessage(target: Target): string {
  const explicit = getExplicitMode(target);
  const current = explicit
    ? t(`toolview.mode.${explicit}`)
    : t("toolview.current.inherited", { mode: t(`toolview.mode.${getInheritedMode(target)}`) });
  const title = target.project
    ? t("toolview.title.project", { project: target.project.worktree })
    : t("toolview.title");

  return `${title}\n${t("toolview.current", { mode: current })}\n\n${t("toolview.hint")}`;
}

function buildKeyboard(target: Target): InlineKeyboard {
  const explicit = getExplicitMode(target);
  const keyboard = new InlineKeyboard();
  for (const mode of TOOL_OUTPUT_MODES) {
    const label = t(`toolview.mode.${mode}`);
    keyboard.text(mode === explicit ? `✅ ${label}` : label, `${CALLBACK_PREFIX}${mode}`);
  }

  keyboard.row();
  const inheritLabel = t("toolview.mode.inherit");
  keyboard.text(explicit ? inheritLabel : `✅ ${inheritLabel}`, `${CALLBACK_PREFIX}${INHERIT}`);
  return keyboard;
}

export async function toolviewCommand(ctx: CommandContext<Context>): Promise<void> {
  const target = resolveTarget(ctx);
  const message = buildMessage(target);
  const replyMarkup = buildKeyboard(target);

  if (!ctx.chat) {
    await ctx.reply(message, { reply_markup: replyMarkup });
    return;
  }

  await ctx.api.sendMessage(ctx.chat.id, message, {
    ...getThreadSendOptions(ctx.message?.message_thread_id ?? null),
    reply_markup: replyMarkup,
  });
}

export async function handleToolviewCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  const choice = data.slice(CALLBACK_PREFIX.length);
  if (!isChoice(choice)) {
    return false;
  }

  const target = resolveTarget(ctx);
  const mode = choice === INHERIT ? undefined : choice;
  if (target.project) {
    await setProjectToolOutputMode(target.project.serverId, target.project.worktree, mode);
  } else {
    setToolOutputMode(mode, target.scopeKey);
  }

  const label = mode ? t(`toolview.mode.${mode}`) : t("toolview.mode.inherit");
  await ctx.answerCallbackQuery({ text: t("toolview.changed", { mode: label }) });
  await ctx
    .editMessageText(buildMessage(target), { reply_markup: buildKeyboard(target) })
    .catch(() => undefined);
  return true;
}
