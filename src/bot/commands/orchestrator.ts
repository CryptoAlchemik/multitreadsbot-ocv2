import type { CommandContext, Context } from "grammy";
import { t } from "../../i18n/index.js";
import {
  ORCHESTRATOR_CALLBACKS,
  ORCHESTRATOR_CALLBACK_PREFIX,
} from "../../orchestrator/keyboard.js";
import type { OrchestratorManager } from "../../orchestrator/manager.js";
import type { OrchestratorScheduler } from "../../orchestrator/scheduler.js";
import {
  ORCHESTRATOR_AUTONOMY_LEVELS,
  ORCHESTRATOR_MODES,
  ORCHESTRATOR_PRIORITY_LEVELS,
  type OrchestratorAutonomy,
  type OrchestratorMode,
  type OrchestratorPriorityLevel,
} from "../../orchestrator/types.js";
import { getOrchestratorSettings, setOrchestratorSettings } from "../../settings/manager.js";
import { logger } from "../../utils/logger.js";

const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 1440;

export interface OrchestratorRuntimeHandle {
  manager: OrchestratorManager;
  scheduler: OrchestratorScheduler;
}

export interface OrchestratorCommandDeps {
  /** Returns the running runtime (creating it when enabled); null when disabled or no forum chat. */
  getRuntime(ctx: Context): OrchestratorRuntimeHandle | null;
  stopRuntime(): void;
}

export interface ParsedOrchestratorArgs {
  subcommand: string;
  args: string[];
}

export function parseOrchestratorArgs(raw: string): ParsedOrchestratorArgs {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  return { subcommand: (parts[0] ?? "help").toLowerCase(), args: parts.slice(1) };
}

function includesValue<T extends string>(
  values: readonly T[],
  value: string | undefined,
): value is T {
  return value !== undefined && (values as readonly string[]).includes(value);
}

function renderStatus(): string {
  const settings = getOrchestratorSettings();
  const priorities = Object.entries(settings.priorities)
    .map(([project, level]) => `${project}=${level}`)
    .join(", ");
  return t("orchestrator.status", {
    enabled: settings.enabled ? "on" : "off",
    mode: settings.mode,
    autonomy: settings.autonomy,
    interval: String(settings.checkIntervalMinutes),
    session: settings.sessionId ?? "-",
    priorities: priorities || "-",
  });
}

async function handleOn(ctx: Context, deps: OrchestratorCommandDeps): Promise<void> {
  await setOrchestratorSettings({ enabled: true });
  const runtime = deps.getRuntime(ctx);
  if (!runtime) {
    await ctx.reply(t("orchestrator.unavailable"));
    return;
  }
  await ctx.reply(t("orchestrator.on.starting"));
  const session = await runtime.manager.ensureSession();
  if (!session) {
    await ctx.reply(t("orchestrator.on.session_failed"));
    return;
  }
  await runtime.manager.tick("manual");
  await ctx.reply(t("orchestrator.on.done"));
}

async function handleOff(ctx: Context, deps: OrchestratorCommandDeps): Promise<void> {
  await setOrchestratorSettings({ enabled: false });
  deps.stopRuntime();
  await ctx.reply(t("orchestrator.off.done"));
}

async function handleMode(ctx: Context, args: string[]): Promise<void> {
  const mode = args[0]?.toLowerCase();
  if (!includesValue<OrchestratorMode>(ORCHESTRATOR_MODES, mode)) {
    await ctx.reply(t("orchestrator.mode.usage"));
    return;
  }
  await setOrchestratorSettings({ mode });
  await ctx.reply(t("orchestrator.mode.set", { mode }));
}

async function handleAutonomy(ctx: Context, args: string[]): Promise<void> {
  const autonomy = args[0]?.toLowerCase();
  if (!includesValue<OrchestratorAutonomy>(ORCHESTRATOR_AUTONOMY_LEVELS, autonomy)) {
    await ctx.reply(t("orchestrator.autonomy.usage"));
    return;
  }
  await setOrchestratorSettings({ autonomy });
  await ctx.reply(t("orchestrator.autonomy.set", { autonomy }));
}

async function handleInterval(
  ctx: Context,
  deps: OrchestratorCommandDeps,
  args: string[],
): Promise<void> {
  const minutes = Number(args[0]);
  if (
    !Number.isInteger(minutes) ||
    minutes < MIN_INTERVAL_MINUTES ||
    minutes > MAX_INTERVAL_MINUTES
  ) {
    await ctx.reply(
      t("orchestrator.interval.invalid", {
        min: String(MIN_INTERVAL_MINUTES),
        max: String(MAX_INTERVAL_MINUTES),
      }),
    );
    return;
  }
  await setOrchestratorSettings({ checkIntervalMinutes: minutes });
  deps.stopRuntime();
  deps.getRuntime(ctx);
  await ctx.reply(t("orchestrator.interval.set", { minutes: String(minutes) }));
}

async function handlePrio(
  ctx: Context,
  deps: OrchestratorCommandDeps,
  args: string[],
): Promise<void> {
  const [project, levelRaw] = args;
  const level = levelRaw?.toLowerCase();
  if (!project) {
    await ctx.reply(t("orchestrator.prio.usage"));
    return;
  }
  const runtime = deps.getRuntime(ctx);
  if (level === "clear") {
    if (runtime) {
      await runtime.manager.handleOperatorPriority(project, null);
    } else {
      await setOrchestratorSettings({
        priorities: Object.fromEntries(
          Object.entries(getOrchestratorSettings().priorities).filter(([key]) => key !== project),
        ),
      });
    }
    await ctx.reply(t("orchestrator.prio.cleared", { project }));
    return;
  }
  if (!includesValue<OrchestratorPriorityLevel>(ORCHESTRATOR_PRIORITY_LEVELS, level)) {
    await ctx.reply(t("orchestrator.prio.usage"));
    return;
  }
  if (runtime) {
    await runtime.manager.handleOperatorPriority(project, level);
  } else {
    await setOrchestratorSettings({
      priorities: { ...getOrchestratorSettings().priorities, [project]: level },
    });
  }
  await ctx.reply(t("orchestrator.prio.set", { project, level }));
}

async function handleTick(ctx: Context, deps: OrchestratorCommandDeps): Promise<void> {
  const runtime = deps.getRuntime(ctx);
  if (!runtime) {
    await ctx.reply(t("orchestrator.disabled"));
    return;
  }
  await ctx.reply(t("orchestrator.tick.started"));
  await runtime.manager.tick("manual");
}

export function createOrchestratorCommand(deps: OrchestratorCommandDeps) {
  return async function orchestratorCommand(ctx: CommandContext<Context>): Promise<void> {
    const raw = typeof ctx.match === "string" ? ctx.match : "";
    const { subcommand, args } = parseOrchestratorArgs(raw);
    try {
      switch (subcommand) {
        case "help":
          await ctx.reply(t("orchestrator.guide"));
          return;
        case "on":
          await handleOn(ctx, deps);
          return;
        case "off":
          await handleOff(ctx, deps);
          return;
        case "mode":
          await handleMode(ctx, args);
          return;
        case "autonomy":
          await handleAutonomy(ctx, args);
          return;
        case "interval":
          await handleInterval(ctx, deps, args);
          return;
        case "prio":
          await handlePrio(ctx, deps, args);
          return;
        case "tick":
          await handleTick(ctx, deps);
          return;
        case "status":
          await ctx.reply(renderStatus());
          return;
        default:
          await ctx.reply(t("orchestrator.unknown", { subcommand }));
      }
    } catch (error) {
      logger.error(`[Orchestrator] Command failed (${subcommand})`, error);
      await ctx.reply(t("orchestrator.failed"));
    }
  };
}

export async function handleOrchestratorCallback(
  ctx: Context,
  deps: OrchestratorCommandDeps,
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(ORCHESTRATOR_CALLBACK_PREFIX)) {
    return false;
  }

  try {
    if (data === ORCHESTRATOR_CALLBACKS.QUOTAS) {
      await ctx.answerCallbackQuery({ text: t("orchestrator.quotas_hint") });
      return true;
    }

    const runtime = deps.getRuntime(ctx);
    if (!runtime) {
      await ctx.answerCallbackQuery({ text: t("orchestrator.disabled") });
      return true;
    }

    if (data === ORCHESTRATOR_CALLBACKS.TICK) {
      await ctx.answerCallbackQuery({ text: t("orchestrator.tick.started") });
      await runtime.manager.tick("manual");
      return true;
    }

    if (data === ORCHESTRATOR_CALLBACKS.MODE) {
      const next: OrchestratorMode = getOrchestratorSettings().mode === "auto" ? "manual" : "auto";
      await setOrchestratorSettings({ mode: next });
      await ctx.answerCallbackQuery({ text: t("orchestrator.mode.set", { mode: next }) });
      return true;
    }

    await ctx.answerCallbackQuery({ text: t("callback.unknown_command") });
    return true;
  } catch (error) {
    logger.error("[Orchestrator] Callback failed", error);
    await ctx.answerCallbackQuery({ text: t("orchestrator.failed") }).catch(() => undefined);
    return true;
  }
}
