import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandContext, Context } from "grammy";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  state: {
    enabled: false,
    mode: "manual",
    checkIntervalMinutes: 15,
    autonomy: "propose",
    priorities: {} as Record<string, string>,
    sessionId: undefined as string | undefined,
  },
}));

vi.mock("../../../src/settings/manager.js", () => ({
  getOrchestratorSettings: () => ({ ...mocked.state }),
  setOrchestratorSettings: vi.fn(async (partial: Record<string, unknown>) => {
    Object.assign(mocked.state, partial);
  }),
}));

import {
  createOrchestratorCommand,
  handleOrchestratorCallback,
  parseOrchestratorArgs,
  type OrchestratorCommandDeps,
  type OrchestratorRuntimeHandle,
} from "../../../src/bot/commands/orchestrator.js";

function makeCommandCtx(match: string): {
  ctx: CommandContext<Context>;
  reply: ReturnType<typeof vi.fn>;
} {
  const reply = vi.fn().mockResolvedValue(true);
  return { ctx: { match, reply } as unknown as CommandContext<Context>, reply };
}

function makeRuntime(): OrchestratorRuntimeHandle & {
  tick: ReturnType<typeof vi.fn>;
  ensureSession: ReturnType<typeof vi.fn>;
  handleOperatorPriority: ReturnType<typeof vi.fn>;
} {
  const tick = vi.fn().mockResolvedValue(undefined);
  const ensureSession = vi.fn().mockResolvedValue({ sessionId: "ses_1", serverId: "local" });
  const handleOperatorPriority = vi.fn().mockResolvedValue(undefined);
  return {
    manager: { tick, ensureSession, handleOperatorPriority },
    scheduler: {},
    tick,
    ensureSession,
    handleOperatorPriority,
  } as never;
}

describe("parseOrchestratorArgs", () => {
  it("defaults to help and lowercases the subcommand", () => {
    expect(parseOrchestratorArgs("")).toEqual({ subcommand: "help", args: [] });
    expect(parseOrchestratorArgs("  MODE auto ")).toEqual({ subcommand: "mode", args: ["auto"] });
    expect(parseOrchestratorArgs("prio /srv/a high")).toEqual({
      subcommand: "prio",
      args: ["/srv/a", "high"],
    });
  });
});

describe("orchestrator command", () => {
  let runtime: ReturnType<typeof makeRuntime>;
  let deps: OrchestratorCommandDeps;
  let getRuntime: ReturnType<typeof vi.fn>;
  let stopRuntime: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setRuntimeLocale("en");
    Object.assign(mocked.state, {
      enabled: false,
      mode: "manual",
      checkIntervalMinutes: 15,
      autonomy: "propose",
      priorities: {},
      sessionId: undefined,
    });
    runtime = makeRuntime();
    getRuntime = vi.fn().mockReturnValue(runtime);
    stopRuntime = vi.fn();
    deps = { getRuntime, stopRuntime } as never;
    return () => resetRuntimeLocale();
  });

  it("shows the step-order guide for help", async () => {
    const { ctx, reply } = makeCommandCtx("");
    await createOrchestratorCommand(deps)(ctx);
    expect(reply.mock.calls[0][0]).toContain("/orchestrator on");
  });

  it("on enables settings, ensures the session and sends the first digest", async () => {
    const { ctx, reply } = makeCommandCtx("on");
    await createOrchestratorCommand(deps)(ctx);
    expect(mocked.state.enabled).toBe(true);
    expect(runtime.ensureSession).toHaveBeenCalledTimes(1);
    expect(runtime.tick).toHaveBeenCalledWith("manual");
    expect(reply).toHaveBeenCalledTimes(2);
  });

  it("on reports a missing runtime", async () => {
    getRuntime.mockReturnValue(null);
    const { ctx, reply } = makeCommandCtx("on");
    await createOrchestratorCommand(deps)(ctx);
    expect(runtime.tick).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it("on stops when the session cannot be created", async () => {
    runtime.ensureSession.mockResolvedValue(null);
    const { ctx } = makeCommandCtx("on");
    await createOrchestratorCommand(deps)(ctx);
    expect(runtime.tick).not.toHaveBeenCalled();
  });

  it("off disables settings and stops the runtime", async () => {
    mocked.state.enabled = true;
    const { ctx } = makeCommandCtx("off");
    await createOrchestratorCommand(deps)(ctx);
    expect(mocked.state.enabled).toBe(false);
    expect(stopRuntime).toHaveBeenCalledTimes(1);
  });

  it("mode accepts only known values", async () => {
    const bad = makeCommandCtx("mode turbo");
    await createOrchestratorCommand(deps)(bad.ctx);
    expect(mocked.state.mode).toBe("manual");

    const good = makeCommandCtx("mode auto");
    await createOrchestratorCommand(deps)(good.ctx);
    expect(mocked.state.mode).toBe("auto");
  });

  it("autonomy accepts only known values", async () => {
    await createOrchestratorCommand(deps)(makeCommandCtx("autonomy godmode").ctx);
    expect(mocked.state.autonomy).toBe("propose");

    await createOrchestratorCommand(deps)(makeCommandCtx("autonomy autonomous").ctx);
    expect(mocked.state.autonomy).toBe("autonomous");
  });

  it("interval validates the range and restarts the runtime", async () => {
    await createOrchestratorCommand(deps)(makeCommandCtx("interval 1").ctx);
    expect(mocked.state.checkIntervalMinutes).toBe(15);
    expect(stopRuntime).not.toHaveBeenCalled();

    await createOrchestratorCommand(deps)(makeCommandCtx("interval 30").ctx);
    expect(mocked.state.checkIntervalMinutes).toBe(30);
    expect(stopRuntime).toHaveBeenCalledTimes(1);
    expect(getRuntime).toHaveBeenCalled();
  });

  it("prio sets and clears priorities through the manager", async () => {
    await createOrchestratorCommand(deps)(makeCommandCtx("prio /srv/a high").ctx);
    expect(runtime.handleOperatorPriority).toHaveBeenCalledWith("/srv/a", "high");

    await createOrchestratorCommand(deps)(makeCommandCtx("prio /srv/a clear").ctx);
    expect(runtime.handleOperatorPriority).toHaveBeenCalledWith("/srv/a", null);

    await createOrchestratorCommand(deps)(makeCommandCtx("prio /srv/a urgent").ctx);
    expect(runtime.handleOperatorPriority).toHaveBeenCalledTimes(2);
  });

  it("prio falls back to settings when the runtime is not running", async () => {
    getRuntime.mockReturnValue(null);
    await createOrchestratorCommand(deps)(makeCommandCtx("prio /srv/a low").ctx);
    expect(mocked.state.priorities).toEqual({ "/srv/a": "low" });

    await createOrchestratorCommand(deps)(makeCommandCtx("prio /srv/a clear").ctx);
    expect(mocked.state.priorities).toEqual({});
  });

  it("tick requires a running runtime", async () => {
    getRuntime.mockReturnValue(null);
    await createOrchestratorCommand(deps)(makeCommandCtx("tick").ctx);
    expect(runtime.tick).not.toHaveBeenCalled();

    getRuntime.mockReturnValue(runtime);
    await createOrchestratorCommand(deps)(makeCommandCtx("tick").ctx);
    expect(runtime.tick).toHaveBeenCalledWith("manual");
  });

  it("status prints current settings", async () => {
    mocked.state.priorities = { "/srv/a": "high" };
    const { ctx, reply } = makeCommandCtx("status");
    await createOrchestratorCommand(deps)(ctx);
    expect(reply.mock.calls[0][0]).toContain("/srv/a=high");
  });

  it("rejects unknown subcommands", async () => {
    const { ctx, reply } = makeCommandCtx("dance");
    await createOrchestratorCommand(deps)(ctx);
    expect(reply.mock.calls[0][0]).toContain("dance");
  });

  it("reports a localized failure when a handler throws", async () => {
    runtime.ensureSession.mockRejectedValue(new Error("boom"));
    const { ctx, reply } = makeCommandCtx("on");
    await createOrchestratorCommand(deps)(ctx);
    const last = reply.mock.calls.at(-1)?.[0] as string;
    expect(last).not.toContain("boom");
  });
});

describe("orchestrator callbacks", () => {
  function makeCallbackCtx(data: string): { ctx: Context; answer: ReturnType<typeof vi.fn> } {
    const answer = vi.fn().mockResolvedValue(true);
    return {
      ctx: { callbackQuery: { data }, answerCallbackQuery: answer } as unknown as Context,
      answer,
    };
  }

  beforeEach(() => {
    setRuntimeLocale("en");
    Object.assign(mocked.state, { mode: "manual" });
    return () => resetRuntimeLocale();
  });

  it("ignores foreign callbacks", async () => {
    const runtime = makeRuntime();
    const deps = { getRuntime: () => runtime, stopRuntime: vi.fn() };
    const { ctx } = makeCallbackCtx("devops:check");
    expect(await handleOrchestratorCallback(ctx, deps)).toBe(false);
  });

  it("tick runs a manual digest", async () => {
    const runtime = makeRuntime();
    const deps = { getRuntime: () => runtime, stopRuntime: vi.fn() };
    const { ctx, answer } = makeCallbackCtx("orchestrator:tick");
    expect(await handleOrchestratorCallback(ctx, deps)).toBe(true);
    expect(runtime.tick).toHaveBeenCalledWith("manual");
    expect(answer).toHaveBeenCalled();
  });

  it("mode toggles between manual and auto", async () => {
    const runtime = makeRuntime();
    const deps = { getRuntime: () => runtime, stopRuntime: vi.fn() };
    await handleOrchestratorCallback(makeCallbackCtx("orchestrator:mode").ctx, deps);
    expect(mocked.state.mode).toBe("auto");
    await handleOrchestratorCallback(makeCallbackCtx("orchestrator:mode").ctx, deps);
    expect(mocked.state.mode).toBe("manual");
  });

  it("answers with a hint when the runtime is off", async () => {
    const deps = { getRuntime: () => null, stopRuntime: vi.fn() };
    const { ctx, answer } = makeCallbackCtx("orchestrator:tick");
    expect(await handleOrchestratorCallback(ctx, deps)).toBe(true);
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("quotas button points to /quotas without a runtime", async () => {
    const deps = { getRuntime: () => null, stopRuntime: vi.fn() };
    const { ctx, answer } = makeCallbackCtx("orchestrator:quotas");
    expect(await handleOrchestratorCallback(ctx, deps)).toBe(true);
    expect(answer.mock.calls[0][0].text).toContain("/quotas");
  });
});
