import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, CommandContext, Context } from "grammy";
import { createGoalCommand } from "../../../src/bot/commands/goal.js";
import { getScopeKeyFromContext } from "../../../src/bot/scope.js";
import { t } from "../../../src/i18n/index.js";
import type { ServerConfig } from "../../../src/server/types.js";

const SESSION_ID = "ses_test1234";
const DIRECTORY = "/projects/demo";
const OPENCHAMBER_URL = "http://127.0.0.1:3011";
const PINNED_MESSAGE_ID = 555;

const mocked = vi.hoisted(() => ({
  goalPins: new Map<string, { sessionId: string; messageId: number }>(),
  currentSession: {
    serverId: "default",
    id: "ses_test1234",
    title: "Session",
    directory: "/projects/demo",
  } as { serverId: string; id: string; title: string; directory: string } | null,
  server: {
    id: "default",
    name: "Default OpenCode",
    enabled: true,
    api: { url: "http://localhost:4096" },
    management: { mode: "external" },
  } as ServerConfig,
  commandListMock: vi.fn(),
  sessionActiveMock: vi.fn(),
  sessionCommandMock: vi.fn(),
  applySessionSelectionMock: vi.fn(),
  safeBackgroundTaskMock: vi.fn(),
  ensureEventSubscriptionMock: vi.fn(),
  processUserPromptMock: vi.fn(),
}));

vi.mock("../../../src/bot/handlers/prompt.js", () => ({
  processUserPrompt: mocked.processUserPromptMock,
}));

vi.mock("../../../src/session/manager.js", () => ({
  getCurrentSession: vi.fn(() => mocked.currentSession),
}));

vi.mock("../../../src/server/client-scope.js", () => ({
  getClientForServer: vi.fn(async () => ({
    serverId: mocked.server.id,
    server: mocked.server,
    client: {
      command: { list: mocked.commandListMock },
      session: {
        active: mocked.sessionActiveMock,
        command: mocked.sessionCommandMock,
      },
    },
  })),
}));

vi.mock("../../../src/opencode/session/selection.js", () => ({
  applySessionSelection: mocked.applySessionSelectionMock,
}));

vi.mock("../../../src/agent/manager.js", () => ({
  getStoredAgent: vi.fn(() => undefined),
  resolveProjectAgent: vi.fn(async () => undefined),
}));

vi.mock("../../../src/model/manager.js", () => ({
  getStoredModel: vi.fn(() => ({ providerID: "p", modelID: "m", variant: undefined })),
}));

vi.mock("../../../src/utils/safe-background-task.js", () => ({
  safeBackgroundTask: mocked.safeBackgroundTaskMock,
}));

vi.mock("../../../src/goal/pin-store.js", () => ({
  getGoalPin: vi.fn(async (scopeKey: string) => mocked.goalPins.get(scopeKey) ?? null),
  setGoalPin: vi.fn(async (scopeKey: string, pin: { sessionId: string; messageId: number }) => {
    mocked.goalPins.set(scopeKey, pin);
  }),
  removeGoalPin: vi.fn(async (scopeKey: string) => {
    mocked.goalPins.delete(scopeKey);
  }),
}));

function createContext(match: string): CommandContext<Context> {
  return {
    match,
    chat: { id: 100, type: "private" },
    reply: vi.fn().mockResolvedValue({ message_id: 1 }),
    api: {
      sendMessage: vi.fn().mockResolvedValue({ message_id: PINNED_MESSAGE_ID }),
      pinChatMessage: vi.fn().mockResolvedValue(true),
      unpinChatMessage: vi.fn().mockResolvedValue(true),
    },
  } as unknown as CommandContext<Context>;
}

function pinnedText(objective: string): string {
  return t("goal.pinned_message", { objective });
}

function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...Object.fromEntries(new Headers(headers)) },
  });
}

function loginResponse(cookie: string): Response {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: [
      ["Content-Type", "application/json"],
      ["Set-Cookie", `oc_session=${cookie}; Path=/; HttpOnly`],
    ],
  });
}

function setOpenChamberServer(): void {
  mocked.server = {
    ...mocked.server,
    goal: {
      provider: "openchamber",
      openchamber: { url: OPENCHAMBER_URL },
    },
  };
}

function setProvider(provider: "off" | "omo"): void {
  mocked.server = { ...mocked.server, goal: { provider } };
}

function goalRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "goal1",
    objective: "",
    objectiveFile: true,
    status: "active",
    tokenBudget: null,
    tokensUsed: 120,
    turnsUsed: 3,
    blockedStreak: 0,
    note: "",
    statusReason: "",
    lastAccountedMessageID: "",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function fetchCalls(fetchMock: ReturnType<typeof vi.fn>, method: string, path: string) {
  return fetchMock.mock.calls.filter(
    ([url, init]) =>
      String(url) === `${OPENCHAMBER_URL}${path}` &&
      ((init as RequestInit | undefined)?.method ?? "GET") === method,
  );
}

describe("bot/commands/goal", () => {
  const goalCommand = createGoalCommand({
    bot: {} as Bot<Context>,
    ensureEventSubscription: mocked.ensureEventSubscriptionMock,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.processUserPromptMock.mockResolvedValue(true);
    mocked.goalPins.clear();
    mocked.currentSession = {
      serverId: "default",
      id: SESSION_ID,
      title: "Session",
      directory: DIRECTORY,
    };
    mocked.server = {
      id: "default",
      name: "Default OpenCode",
      enabled: true,
      api: { url: "http://localhost:4096" },
      management: { mode: "external" },
    };
    mocked.commandListMock.mockResolvedValue({ data: [] });
    mocked.sessionActiveMock.mockResolvedValue({});
    mocked.sessionCommandMock.mockResolvedValue(undefined);
    mocked.applySessionSelectionMock.mockResolvedValue(undefined);
    mocked.safeBackgroundTaskMock.mockImplementation(() => undefined);
    mocked.ensureEventSubscriptionMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("no session and provider off", () => {
    it("replies that there is no active session", async () => {
      mocked.currentSession = null;
      const ctx = createContext("");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(t("goal.no_session"), {});
    });

    it("replies that goal is disabled when the server has no goal provider", async () => {
      const ctx = createContext("pause");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(
        t("goal.disabled", { server: "Default OpenCode" }),
        {},
      );
      expect(mocked.sessionCommandMock).not.toHaveBeenCalled();
    });
  });

  describe("provider omo", () => {
    beforeEach(() => {
      setProvider("omo");
    });

    it("forwards the raw arguments to the goal OpenCode command when it exists", async () => {
      mocked.commandListMock.mockResolvedValue({
        data: [{ name: "goal", description: "Goal" }],
      });
      const ctx = createContext("ship the release");

      await goalCommand(ctx);
      const [task] = mocked.safeBackgroundTaskMock.mock.calls[0] as [{ task: () => Promise<void> }];
      await task.task();

      expect(mocked.commandListMock).toHaveBeenCalledWith({
        location: { directory: DIRECTORY },
      });
      expect(mocked.ensureEventSubscriptionMock).toHaveBeenCalledWith("default", DIRECTORY);
      expect(mocked.sessionCommandMock).toHaveBeenCalledWith({
        sessionID: SESSION_ID,
        name: "goal",
        text: "ship the release",
      });
    });

    it("replies unavailable when the OpenCode server has no goal command", async () => {
      mocked.commandListMock.mockResolvedValue({ data: [{ name: "init" }] });
      const ctx = createContext("pause");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(t("goal.omo_unavailable"), {});
      expect(mocked.safeBackgroundTaskMock).not.toHaveBeenCalled();
      expect(mocked.sessionCommandMock).not.toHaveBeenCalled();
    });

    it("rejects a new objective while the session is busy", async () => {
      mocked.commandListMock.mockResolvedValue({ data: [{ name: "goal" }] });
      mocked.sessionActiveMock.mockResolvedValue({ [SESSION_ID]: {} });
      const ctx = createContext("new objective");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(t("bot.session_busy"), {});
      expect(mocked.safeBackgroundTaskMock).not.toHaveBeenCalled();
    });

    it("still forwards pause while the session is busy", async () => {
      mocked.commandListMock.mockResolvedValue({ data: [{ name: "goal" }] });
      mocked.sessionActiveMock.mockResolvedValue({ [SESSION_ID]: {} });
      const ctx = createContext("pause");

      await goalCommand(ctx);

      expect(mocked.safeBackgroundTaskMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("provider openchamber", () => {
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      setOpenChamberServer();
      fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-1");
        }
        if (method === "PUT" && String(url).includes("/api/goals/objective/")) {
          return jsonResponse({ ok: true });
        }
        if (method === "POST" && String(url).includes("/metadata")) {
          return jsonResponse({ metadata: {} });
        }
        if (method === "GET" && String(url).includes("/metadata")) {
          return jsonResponse({ metadata: { openchamber: { goal: goalRecord() } } });
        }
        if (method === "GET" && String(url).includes("/api/goals/objective/")) {
          return jsonResponse({ content: "Ship the release" });
        }
        if (method === "DELETE") {
          return jsonResponse({ ok: true });
        }
        return new Response("not found", { status: 404 });
      });
      vi.stubGlobal("fetch", fetchMock);
    });

    it("writes the objective file and then arms the goal with an active metadata patch", async () => {
      const ctx = createContext("Ship the release");

      await goalCommand(ctx);

      const putCalls = fetchCalls(fetchMock, "PUT", `/api/goals/objective/${SESSION_ID}`);
      expect(putCalls).toHaveLength(1);
      expect(JSON.parse(String((putCalls[0][1] as RequestInit).body))).toEqual({
        content: "Ship the release",
      });

      const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
      expect(patchCalls).toHaveLength(1);
      const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
        patch: { openchamber: { goal: Record<string, unknown> } };
        directory: string;
      };
      expect(patchBody.directory).toBe(DIRECTORY);
      expect(patchBody.patch.openchamber.goal).toMatchObject({
        objective: "",
        objectiveFile: true,
        status: "active",
        tokenBudget: null,
        tokensUsed: 0,
        turnsUsed: 0,
      });
      expect(ctx.reply).toHaveBeenLastCalledWith(
        expect.stringContaining(t("goal.set")),
        {},
      );
    });

    it("pauses the goal with a status patch", async () => {
      const ctx = createContext("pause");

      await goalCommand(ctx);

      const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
      const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
        patch: { openchamber: { goal: Record<string, unknown> } };
      };
      expect(patchBody.patch.openchamber.goal).toMatchObject({
        status: "paused",
        statusReason: "paused from telegram",
      });
      expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.paused")), {});
    });

    it("resumes the goal with an active status patch", async () => {
      const ctx = createContext("resume");

      await goalCommand(ctx);

      const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
      const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
        patch: { openchamber: { goal: Record<string, unknown> } };
      };
      expect(patchBody.patch.openchamber.goal).toMatchObject({
        status: "active",
        statusReason: "resumed",
      });
      expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.resumed")), {});
    });

    it("sends the objective to the agent after arming the goal", async () => {
      const ctx = createContext("Ship the release");

      await goalCommand(ctx);

      expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
      expect(mocked.processUserPromptMock).toHaveBeenCalledWith(ctx, "Ship the release", expect.anything());
      expect(fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`)).toHaveLength(1);
      expect(ctx.reply).toHaveBeenLastCalledWith(
        expect.stringContaining(t("goal.set")),
        {},
      );
    });

    it("does not send a prompt when the goal write fails", async () => {
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-3");
        }
        if ((init?.method ?? "GET") === "POST") {
          return new Response("boom", { status: 500 });
        }
        return jsonResponse({ ok: true });
      });
      const ctx = createContext("Ship the release");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenLastCalledWith(t("goal.error"), {});
      expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
    });

    it("sends a continuation prompt with the objective on resume", async () => {
      const ctx = createContext("resume");

      await goalCommand(ctx);

      expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
      const [, sentText] = mocked.processUserPromptMock.mock.calls[0] as [unknown, string];
      expect(sentText).toContain("Continue working toward the active session goal.");
      expect(sentText).toContain("<objective>\nShip the release\n</objective>");
      expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.resumed")), {});
    });

    it("escapes the objective when it is wrapped for the continuation prompt", async () => {
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-1");
        }
        if (method === "POST" && String(url).includes("/metadata")) {
          return jsonResponse({ metadata: {} });
        }
        if (method === "GET" && String(url).includes("/metadata")) {
          return jsonResponse({ metadata: { openchamber: { goal: goalRecord({ objectiveFile: false, objective: "a < b & c" }) } } });
        }
        return new Response("not found", { status: 404 });
      });
      const ctx = createContext("resume");

      await goalCommand(ctx);

      const [, sentText] = mocked.processUserPromptMock.mock.calls[0] as [unknown, string];
      expect(sentText).toContain("<objective>\na &lt; b &amp; c\n</objective>");
    });

    it("does not send a prompt on pause, clear or status", async () => {
      for (const argumentsText of ["pause", "clear", ""]) {
        const ctx = createContext(argumentsText);
        await goalCommand(ctx);
      }

      expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
    });

    describe("while the session is busy", () => {
      beforeEach(() => {
        mocked.sessionActiveMock.mockResolvedValue({ [SESSION_ID]: {} });
      });

      function dispatchHookOf(callIndex = 0): () => Promise<void> {
        const [, , , , options] = mocked.processUserPromptMock.mock.calls[callIndex] as [
          unknown,
          string,
          unknown,
          unknown[],
          { beforeDispatch: () => Promise<void> },
        ];
        return options.beforeDispatch;
      }

      it("accepts a new objective, pins it and queues the prompt without writing the goal yet", async () => {
        const ctx = createContext("Ship the release");

        await goalCommand(ctx);

        expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining(t("goal.queued")), {});
        expect(ctx.reply).not.toHaveBeenCalledWith(t("bot.session_busy"), expect.anything());
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(getScopeKeyFromContext(ctx))).toEqual({
          sessionId: SESSION_ID,
          messageId: PINNED_MESSAGE_ID,
        });
        expect(fetchCalls(fetchMock, "PUT", `/api/goals/objective/${SESSION_ID}`)).toHaveLength(0);
        expect(fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`)).toHaveLength(0);
        expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
        expect(mocked.processUserPromptMock).toHaveBeenCalledWith(ctx, "Ship the release", expect.anything(), [], {
          beforeDispatch: expect.any(Function),
        });
      });

      it("arms the goal in the dispatch hook right before the objective prompt is sent", async () => {
        const ctx = createContext("Ship the release");
        await goalCommand(ctx);

        await dispatchHookOf()();

        expect(fetchCalls(fetchMock, "PUT", `/api/goals/objective/${SESSION_ID}`)).toHaveLength(1);
        const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
        expect(patchCalls).toHaveLength(1);
        const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
          patch: { openchamber: { goal: Record<string, unknown> } };
        };
        expect(patchBody.patch.openchamber.goal).toMatchObject({ status: "active", turnsUsed: 0 });
        expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
      });

      it("queues a resume as a continuation prompt and flips the goal to active in the hook", async () => {
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining(t("goal.queued")), {});
        expect(fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`)).toHaveLength(0);
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });

        const [, sentText] = mocked.processUserPromptMock.mock.calls[0] as [unknown, string];
        expect(sentText).toContain("<objective>\nShip the release\n</objective>");

        await dispatchHookOf()();

        const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
        expect(patchCalls).toHaveLength(1);
        const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
          patch: { openchamber: { goal: Record<string, unknown> } };
        };
        expect(patchBody.patch.openchamber.goal).toMatchObject({ status: "active", statusReason: "resumed" });
      });

      it("unpins and drops the pin when the deferred goal write fails", async () => {
        const ctx = createContext("Ship the release");
        await goalCommand(ctx);
        expect(mocked.goalPins.has(getScopeKeyFromContext(ctx))).toBe(true);

        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
          if (String(url).endsWith("/auth/session")) {
            return loginResponse("jwt-4");
          }
          if ((init?.method ?? "GET") === "PUT") {
            return jsonResponse({ ok: true });
          }
          return new Response("boom", { status: 500 });
        });

        await expect(dispatchHookOf()()).rejects.toThrow();

        expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID);
        expect(mocked.goalPins.has(getScopeKeyFromContext(ctx))).toBe(false);
      });

      it("unpins when the queued prompt cannot be queued at all", async () => {
        mocked.processUserPromptMock.mockResolvedValueOnce(false);
        const ctx = createContext("Ship the release");

        await goalCommand(ctx);

        expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID);
        expect(mocked.goalPins.has(getScopeKeyFromContext(ctx))).toBe(false);
        expect(fetchCalls(fetchMock, "PUT", `/api/goals/objective/${SESSION_ID}`)).toHaveLength(0);
      });

      it("replies that there is no goal when resuming a session without one", async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
          if (String(url).endsWith("/auth/session")) {
            return loginResponse("jwt-1");
          }
          if ((init?.method ?? "GET") === "GET" && String(url).includes("/metadata")) {
            return jsonResponse({ metadata: {} });
          }
          return new Response("not found", { status: 404 });
        });
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.no_goal")), {});
        expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
      });
    });

    it("still pauses and reads status while the session is busy", async () => {
      mocked.sessionActiveMock.mockResolvedValue({ [SESSION_ID]: {} });

      await goalCommand(createContext("pause"));
      await goalCommand(createContext(""));

      expect(fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`)).toHaveLength(1);
      expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
    });

    it("replies with the prompt error without exposing details when the prompt fails", async () => {
      mocked.processUserPromptMock.mockRejectedValueOnce(new Error("secret internal detail"));
      const ctx = createContext("Ship the release");

      await expect(goalCommand(ctx)).resolves.toBeUndefined();

      expect(ctx.reply).toHaveBeenLastCalledWith(t("bot.prompt_send_error"), {});
      expect(ctx.reply).not.toHaveBeenCalledWith(expect.stringContaining("secret internal detail"), expect.anything());
      expect(ctx.reply).toHaveBeenCalledTimes(2);
    });

    it("clears the goal with a null patch and deletes the objective file", async () => {
      const ctx = createContext("clear");

      await goalCommand(ctx);

      const patchCalls = fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`);
      const patchBody = JSON.parse(String((patchCalls[0][1] as RequestInit).body)) as {
        patch: { openchamber: { goal: unknown } };
      };
      expect(patchBody.patch.openchamber.goal).toBeNull();
      expect(fetchCalls(fetchMock, "DELETE", `/api/goals/objective/${SESSION_ID}`)).toHaveLength(1);
      expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.cleared")), {});
    });

    it("renders status with the stored objective and usage", async () => {
      const ctx = createContext("");

      await goalCommand(ctx);

      const reply = String((ctx.reply as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]);
      expect(reply).toContain(t("goal.status_title", { status: t("goal.state.active") }));
      expect(reply).toContain(t("goal.status_usage", { turns: 3, tokens: 120 }));
      expect(reply).toContain("Ship the release");
    });

    it("reports no goal when OpenChamber has no goal record", async () => {
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-1");
        }
        if ((init?.method ?? "GET") === "GET" && String(url).includes("/metadata")) {
          return jsonResponse({ metadata: {} });
        }
        return new Response("not found", { status: 404 });
      });
      const ctx = createContext("");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenLastCalledWith(
        expect.stringContaining(t("goal.no_goal")),
        {},
      );
    });

    it("logs in again once when the cached cookie is rejected with 401", async () => {
      // First call logs in and caches the cookie; the next call gets 401 and must re-login.
      const ctxFirst = createContext("pause");
      await goalCommand(ctxFirst);
      expect(fetchCalls(fetchMock, "POST", `/api/openchamber/sessions/${SESSION_ID}/metadata`)).toHaveLength(1);

      const loginCountBefore = fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/auth/session"),
      ).length;
      let rejectedOnce = false;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-2");
        }
        if (!rejectedOnce) {
          rejectedOnce = true;
          return new Response("unauthorized", { status: 401 });
        }
        return jsonResponse({ metadata: { openchamber: { goal: goalRecord() } } });
      });

      const ctxSecond = createContext("resume");
      await goalCommand(ctxSecond);

      const loginCountAfter = fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/auth/session"),
      ).length;
      expect(loginCountAfter - loginCountBefore).toBe(1);
      expect(ctxSecond.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.resumed")), {});
    });

    it("replies a generic error without exposing details when OpenChamber fails", async () => {
      fetchMock.mockImplementation(async (url: string) => {
        if (String(url).endsWith("/auth/session")) {
          return loginResponse("jwt-3");
        }
        return new Response("boom", { status: 500 });
      });
      const ctx = createContext("pause");

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenLastCalledWith(t("goal.error"), {});
    });

    it("rejects objectives longer than the maximum length", async () => {
      const ctx = createContext("x".repeat(5001));

      await goalCommand(ctx);

      expect(ctx.reply).toHaveBeenCalledWith(t("goal.objective_too_long", { max: 5000 }), {});
      expect(fetchMock).not.toHaveBeenCalled();
    });

    describe("goal pin", () => {
      const scopeKey = () => getScopeKeyFromContext(createContext(""));

      it("pins a new goal message and stores it for the scope", async () => {
        const ctx = createContext("Ship the release");

        await goalCommand(ctx);

        expect(ctx.api.sendMessage).toHaveBeenCalledWith(100, pinnedText("Ship the release"), {});
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(scopeKey())).toEqual({
          sessionId: SESSION_ID,
          messageId: PINNED_MESSAGE_ID,
        });
      });

      it("unpins the previous goal message when setting a new goal", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("Ship the release");

        await goalCommand(ctx);

        expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(100, 111);
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(scopeKey())?.messageId).toBe(PINNED_MESSAGE_ID);
      });

      it("sends a short objective as one pinned message", async () => {
        const ctx = createContext("Ship the release");

        await goalCommand(ctx);

        expect(ctx.api.sendMessage).toHaveBeenCalledTimes(1);
        expect(ctx.api.sendMessage).toHaveBeenCalledWith(100, pinnedText("Ship the release"), {});
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(scopeKey())).toEqual({
          sessionId: SESSION_ID,
          messageId: PINNED_MESSAGE_ID,
        });
      });

      it("sends a long objective in full across messages and pins only the first", async () => {
        const objective = "x".repeat(5000);
        const ctx = createContext(objective);

        await goalCommand(ctx);

        const sentMessages = (ctx.api.sendMessage as ReturnType<typeof vi.fn>).mock.calls as [number, string][];
        const parts = sentMessages.map(([, text]) => text);
        expect(parts.length).toBeGreaterThanOrEqual(2);
        expect(parts.join("")).toBe(pinnedText(objective));
        expect(parts.every((part) => part.length <= 4096)).toBe(true);
        expect(ctx.api.pinChatMessage).toHaveBeenCalledTimes(1);
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(scopeKey())).toEqual({
          sessionId: SESSION_ID,
          messageId: PINNED_MESSAGE_ID,
        });
      });

      it("unpins and keeps the record on pause", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("pause");

        await goalCommand(ctx);

        expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(100, 111);
        expect(mocked.goalPins.get(scopeKey())).toEqual({ sessionId: SESSION_ID, messageId: 111 });
      });

      it("unpins and removes the record on clear", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("clear");

        await goalCommand(ctx);

        expect(ctx.api.unpinChatMessage).toHaveBeenCalledWith(100, 111);
        expect(mocked.goalPins.has(scopeKey())).toBe(false);
      });

      it("re-pins the same stored message on resume", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, 111, { disable_notification: true });
        expect(ctx.api.sendMessage).not.toHaveBeenCalled();
        expect(mocked.goalPins.get(scopeKey())).toEqual({ sessionId: SESSION_ID, messageId: 111 });
      });

      it("sends and pins a fresh goal message on resume without a record", async () => {
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.api.sendMessage).toHaveBeenCalledWith(100, pinnedText("Ship the release"), {});
        expect(ctx.api.pinChatMessage).toHaveBeenCalledWith(100, PINNED_MESSAGE_ID, {
          disable_notification: true,
        });
        expect(mocked.goalPins.get(scopeKey())).toEqual({
          sessionId: SESSION_ID,
          messageId: PINNED_MESSAGE_ID,
        });
      });

      it("sends a fresh goal message on resume when the record belongs to another session", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: "ses_other123", messageId: 111 });
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.api.pinChatMessage).not.toHaveBeenCalledWith(100, 111, expect.anything());
        expect(ctx.api.sendMessage).toHaveBeenCalledTimes(1);
        expect(mocked.goalPins.get(scopeKey())?.messageId).toBe(PINNED_MESSAGE_ID);
      });

      it("sends a fresh goal message on resume when the stored message can no longer be pinned", async () => {
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("resume");
        vi.mocked(ctx.api.pinChatMessage).mockRejectedValueOnce(new Error("message to pin not found"));

        await goalCommand(ctx);

        expect(ctx.api.sendMessage).toHaveBeenCalledWith(100, pinnedText("Ship the release"), {});
        expect(mocked.goalPins.get(scopeKey())?.messageId).toBe(PINNED_MESSAGE_ID);
      });

      it("does not break the reply when pinning fails", async () => {
        const ctx = createContext("Ship the release");
        vi.mocked(ctx.api.pinChatMessage).mockRejectedValueOnce(new Error("not enough rights"));

        await expect(goalCommand(ctx)).resolves.toBeUndefined();

        expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.set")), {});
      });

      it("does not pin anything when there is no goal", async () => {
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
          if (String(url).endsWith("/auth/session")) {
            return loginResponse("jwt-1");
          }
          if ((init?.method ?? "GET") === "GET" && String(url).includes("/metadata")) {
            return jsonResponse({ metadata: {} });
          }
          return new Response("not found", { status: 404 });
        });
        mocked.goalPins.set(scopeKey(), { sessionId: SESSION_ID, messageId: 111 });
        const ctx = createContext("resume");

        await goalCommand(ctx);

        expect(ctx.reply).toHaveBeenLastCalledWith(expect.stringContaining(t("goal.no_goal")), {});
        expect(ctx.api.sendMessage).not.toHaveBeenCalled();
        expect(ctx.api.pinChatMessage).not.toHaveBeenCalled();
        expect(ctx.api.unpinChatMessage).not.toHaveBeenCalled();
      });
    });
  });
});
