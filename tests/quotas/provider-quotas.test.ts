import { describe, expect, it, vi } from "vitest";
import { CliproxyManagementClient } from "../../src/quotas/cliproxy.js";
import {
  isProviderExhausted,
  loadClaudeAdmissionSnapshot,
  loadProviderQuotas,
  pickWorstWindow,
} from "../../src/quotas/provider-quotas.js";
import type {
  CliproxyAccount,
  ProviderQuota,
  ProviderQuotasSection,
} from "../../src/quotas/types.js";

const BASE_URL = "http://cliproxy.test:8317";
const KEY = "test-management-key";
const NOW = Date.now();
const AUTH_FILES_URL = `${BASE_URL}/v0/management/auth-files`;
const API_CALL_URL = `${BASE_URL}/v0/management/api-call`;

interface ApiCallPayload {
  authIndex: string;
  method: string;
  url: string;
  header?: Record<string, string>;
  data?: string;
}

type ApiCallHandler = (payload: ApiCallPayload) => Response | Promise<Response>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** CLIProxy api-call envelope returned with HTTP 200. */
function envelope(statusCode: number, body: unknown): Response {
  return jsonResponse(200, {
    status_code: statusCode,
    header: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function mockCliproxy(files: CliproxyAccount[], handler: ApiCallHandler) {
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === AUTH_FILES_URL) {
      return jsonResponse(200, { files });
    }
    if (url === API_CALL_URL) {
      return handler(JSON.parse(String(init?.body)) as ApiCallPayload);
    }
    throw new Error(`unexpected URL in test: ${url}`);
  });
  const client = new CliproxyManagementClient(BASE_URL, KEY, fetchImpl);
  return { fetchImpl, client };
}

function apiCallCount(fetchImpl: { mock: { calls: unknown[][] } }): number {
  return fetchImpl.mock.calls.filter(([input]) => String(input) === API_CALL_URL).length;
}

function findProvider(section: ProviderQuotasSection, provider: string): ProviderQuota {
  const found = section.providers.find((entry) => entry.provider === provider);
  if (!found) {
    throw new Error(`provider ${provider} missing from section`);
  }
  return found;
}

const claudeAccount: CliproxyAccount = {
  id: "claude-alice.json",
  auth_index: "idx-claude",
  provider: "claude",
  email: "alice@example.com",
  status: "active",
  disabled: false,
};

const codexAccount: CliproxyAccount = {
  id: "codex-alice.json",
  auth_index: "idx-codex",
  provider: "codex",
  email: "alice@example.com",
  status: "active",
  disabled: false,
};

describe("loadProviderQuotas", () => {
  it("exposes a fresh raw Claude admission snapshot for all enabled accounts", async () => {
    const secondClaude: CliproxyAccount = {
      ...claudeAccount,
      id: "claude-bob.json",
      auth_index: "idx-claude-bob",
      email: "bob@example.com",
    };
    const { client } = mockCliproxy([claudeAccount, secondClaude], (payload) =>
      envelope(200, {
        five_hour: { utilization: payload.authIndex === "idx-claude" ? 20.25 : 31.75, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 40.5, resets_at: "2099-01-02T00:00:00Z" },
      }),
    );

    const snapshot = await loadClaudeAdmissionSnapshot(client, NOW + 1);

    expect(snapshot).toMatchObject({
      kind: "known",
      remainingPercent: 59.5,
      windows: ["5h", "7d"],
    });
    expect(snapshot.kind === "known" && snapshot.fetchedAt).toBeGreaterThan(0);
  });

  it("fails closed when no Claude account is enabled", async () => {
    const disabledAccount = { ...claudeAccount, disabled: true };
    const { client } = mockCliproxy([disabledAccount], () => envelope(200, {}));

    await expect(loadClaudeAdmissionSnapshot(client, NOW)).resolves.toEqual({
      kind: "unknown",
      reason: "missing_account",
    });
  });

  it("fails closed when mandatory Claude windows are absent", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 10, resets_at: "2099-01-01T00:00:00Z" },
      }),
    );

    await expect(loadClaudeAdmissionSnapshot(client, NOW)).resolves.toEqual({
      kind: "unknown",
      reason: "invalid_quota",
    });
  });

  it("includes optional reported Claude windows in conservative admission", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 10, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
        seven_day_opus: { utilization: 91, resets_at: "2099-01-03T00:00:00Z" },
      }),
    );

    await expect(loadClaudeAdmissionSnapshot(client, NOW)).resolves.toMatchObject({
      kind: "known",
      remainingPercent: 9,
    });
  });

  it("fails closed when a reported optional Claude window is malformed", async () => {
    const now = NOW + 2;
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 10, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
        seven_day_sonnet: { utilization: "unknown", resets_at: "2099-01-03T00:00:00Z" },
      }),
    );

    await expect(loadClaudeAdmissionSnapshot(client, now)).resolves.toEqual({
      kind: "unknown",
      reason: "invalid_quota",
    });
  });

  it("fails closed when a reset has already elapsed", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 10, resets_at: "2020-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-01T00:00:00Z" },
      }),
    );

    await expect(loadClaudeAdmissionSnapshot(client, NOW)).resolves.toEqual({
      kind: "unknown",
      reason: "invalid_quota",
    });
  });

  it("refetches expired account quota before returning Claude evidence", async () => {
    const now = Date.now();
    let responses = 0;
    const { client, fetchImpl } = mockCliproxy([claudeAccount], () => {
      responses += 1;
      return envelope(200, {
        five_hour: { utilization: responses === 1 ? 10 : 30, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
      });
    });

    const first = await loadClaudeAdmissionSnapshot(client, now);
    const expired = await loadClaudeAdmissionSnapshot(client, now + 120_000);

    expect(first.kind === "known" && first.remainingPercent).toBe(80);
    expect(expired.kind === "known" && expired.remainingPercent).toBe(70);
    expect(apiCallCount(fetchImpl)).toBe(2);
  });

  it("returns the live reset timestamps as recovery evidence", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 10, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
      }),
    );
    const snapshot = await loadClaudeAdmissionSnapshot(client, NOW);
    expect(snapshot.kind === "known" && snapshot.resetAt).toEqual({
      "5h": Date.parse("2099-01-01T00:00:00Z"),
      "7d": Date.parse("2099-01-02T00:00:00Z"),
    });
  });

  it("fails closed when a required utilization is outside the percentage domain", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 101, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
      }),
    );

    await expect(loadClaudeAdmissionSnapshot(client, NOW)).resolves.toEqual({
      kind: "unknown",
      reason: "invalid_quota",
    });
  });

  it("uses raw utilization rather than rounded display percentage", async () => {
    const { client } = mockCliproxy([claudeAccount], () =>
      envelope(200, {
        five_hour: { utilization: 69.6, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 70.4, resets_at: "2099-01-02T00:00:00Z" },
      }),
    );

    const snapshot = await loadClaudeAdmissionSnapshot(client, NOW);

    expect(snapshot.kind === "known" && snapshot.remainingPercent).toBeCloseTo(29.6);
  });

  it("coalesces overlapping snapshots for the same Claude account", async () => {
    let releaseResponse: (() => void) | undefined;
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    const { client, fetchImpl } = mockCliproxy([claudeAccount], async () => {
      await responseGate;
      return envelope(200, {
        five_hour: { utilization: 10, resets_at: "2099-01-01T00:00:00Z" },
        seven_day: { utilization: 20, resets_at: "2099-01-02T00:00:00Z" },
      });
    });

    const first = loadClaudeAdmissionSnapshot(client, NOW);
    const second = loadClaudeAdmissionSnapshot(client, NOW + 1);
    await Promise.resolve();
    releaseResponse?.();
    const snapshots = await Promise.all([first, second]);

    expect(apiCallCount(fetchImpl)).toBe(1);
    expect(snapshots[0]).toEqual(snapshots[1]);
  });

  it("returns disabled without a client", async () => {
    const section = await loadProviderQuotas(null, NOW);

    expect(section).toEqual({ status: "disabled", providers: [], fetchedAt: NOW });
  });

  it("parses claude usage windows with masked label and sends the token placeholder", async () => {
    const { client, fetchImpl } = mockCliproxy([claudeAccount], (payload) => {
      expect(payload.url).toBe("https://api.anthropic.com/api/oauth/usage");
      return envelope(200, {
        five_hour: { utilization: 35, resets_at: "2026-10-16T14:00:00Z" },
        seven_day: { utilization: 77, resets_at: "2026-10-19T00:00:00Z" },
        seven_day_opus: null,
        seven_day_sonnet: null,
        extra_usage: { is_enabled: false },
        limits: [],
      });
    });

    const section = await loadProviderQuotas(client, NOW);
    const claude = findProvider(section, "claude");

    expect(section.status).toBe("ok");
    expect(section.providers.map((entry) => entry.provider)).toEqual([
      "antigravity",
      "claude",
      "codex",
      "gemini",
      "kimi",
      "xai",
    ]);
    expect(claude.status).toBe("ok");
    expect(claude.accounts).toEqual([
      {
        accountLabel: "al***@example.com",
        status: "ok",
        windows: [
          {
            label: "5h",
            usedPercent: 35,
            remainingPercent: 65,
            resetsAt: Date.parse("2026-10-16T14:00:00Z"),
          },
          {
            label: "7d",
            usedPercent: 77,
            remainingPercent: 23,
            resetsAt: Date.parse("2026-10-19T00:00:00Z"),
          },
        ],
      },
    ]);
    const [payload] = fetchImpl.mock.calls
      .filter(([input]) => String(input) === API_CALL_URL)
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as ApiCallPayload);
    expect(payload?.authIndex).toBe("idx-claude");
    expect(payload?.header).toMatchObject({
      Authorization: "Bearer $TOKEN$",
      "anthropic-beta": "oauth-2025-04-20",
    });
  });

  it("parses codex windows, plan and credits and ignores identity fields", async () => {
    const { client } = mockCliproxy([codexAccount], () =>
      envelope(200, {
        plan_type: "plus",
        user_id: "user-xyz",
        account_id: "acct-123",
        email: "alice@example.com",
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: {
            used_percent: 35,
            limit_window_seconds: 18000,
            reset_after_seconds: 7200,
            reset_at: 1792200000,
          },
          secondary_window: {
            used_percent: 77,
            limit_window_seconds: 604800,
            reset_after_seconds: 259200,
            reset_at: 1792500000,
          },
        },
        credits: { has_credits: true, unlimited: false, balance: "0" },
      }),
    );

    const codex = findProvider(await loadProviderQuotas(client, NOW), "codex");

    expect(codex.status).toBe("ok");
    expect(codex.accounts[0]).toEqual({
      accountLabel: "al***@example.com",
      plan: "plus",
      status: "ok",
      windows: [
        { label: "5h", usedPercent: 35, remainingPercent: 65, resetsAt: 1792200000000 },
        { label: "7d", usedPercent: 77, remainingPercent: 23, resetsAt: 1792500000000 },
        {
          label: "credits",
          usedPercent: null,
          remainingPercent: null,
          resetsAt: null,
          note: "balance 0",
        },
      ],
    });
  });

  it("reports codex as limited when limit_reached is set", async () => {
    const { client } = mockCliproxy([codexAccount], () =>
      envelope(200, {
        plan_type: "plus",
        rate_limit: {
          allowed: false,
          limit_reached: true,
          primary_window: {
            used_percent: 100,
            limit_window_seconds: 18000,
            reset_after_seconds: 60,
          },
        },
      }),
    );

    const codex = findProvider(await loadProviderQuotas(client, NOW), "codex");

    expect(codex.status).toBe("limited");
    expect(codex.accounts[0]?.status).toBe("limited");
  });

  it("sorts antigravity models by lowest remaining and skips models without quotaInfo", async () => {
    const antigravityAccount: CliproxyAccount = {
      id: "antigravity-alice.json",
      auth_index: "idx-antigravity",
      provider: "antigravity",
      email: "alice@example.com",
      status: "active",
      project_id: "proj-1",
    };
    const { client, fetchImpl } = mockCliproxy([antigravityAccount], () =>
      envelope(200, {
        models: {
          "gemini-3-pro": {
            displayName: "Gemini 3 Pro",
            quotaInfo: { remainingFraction: 1, resetTime: "2026-10-16T18:00:00Z" },
          },
          "claude-sonnet-4-5": {
            displayName: "Claude Sonnet 4.5",
            quotaInfo: { remainingFraction: 0.25, resetTime: "2026-10-16T18:00:00Z" },
          },
          "internal-model": { displayName: "Internal" },
        },
      }),
    );

    const antigravity = findProvider(await loadProviderQuotas(client, NOW), "antigravity");

    expect(antigravity.status).toBe("ok");
    expect(antigravity.accounts[0]?.windows).toEqual([
      {
        label: "Claude Sonnet 4.5",
        usedPercent: 75,
        remainingPercent: 25,
        resetsAt: Date.parse("2026-10-16T18:00:00Z"),
      },
      {
        label: "Gemini 3 Pro",
        usedPercent: 0,
        remainingPercent: 100,
        resetsAt: Date.parse("2026-10-16T18:00:00Z"),
      },
    ]);
    const payload = fetchImpl.mock.calls
      .filter(([input]) => String(input) === API_CALL_URL)
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as ApiCallPayload)[0];
    expect(payload?.method).toBe("POST");
    expect(payload?.url).toBe(
      "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
    );
    expect(payload?.data).toBe(JSON.stringify({ project: "proj-1" }));
  });

  it("parses antigravity group summary buckets into 5h and weekly windows", async () => {
    const antigravityAccount: CliproxyAccount = {
      id: "antigravity-alice.json",
      auth_index: "idx-antigravity",
      provider: "antigravity",
      email: "alice@example.com",
      status: "active",
      project_id: "proj-1",
    };
    const { client } = mockCliproxy([antigravityAccount], () =>
      envelope(200, {
        groups: [
          {
            displayName: "Gemini Models",
            buckets: [
              { window: "weekly", remainingFraction: 0.5, resetTime: "2026-10-16T18:00:00Z" },
              { window: "5h", remainingFraction: 0.8, resetTime: "2026-10-16T12:00:00Z" },
            ],
          },
        ],
      }),
    );

    const antigravity = findProvider(await loadProviderQuotas(client, NOW), "antigravity");

    expect(antigravity.accounts[0]?.windows.map((window) => window.label)).toEqual([
      "Gemini 5h",
      "Gemini 7d",
    ]);
    expect(antigravity.accounts[0]?.windows[1]?.usedPercent).toBe(50);
  });

  it("falls back to fetchAvailableModels when the summary endpoint has no groups", async () => {
    const antigravityAccount: CliproxyAccount = {
      id: "antigravity-alice.json",
      auth_index: "idx-antigravity",
      provider: "antigravity",
      email: "alice@example.com",
      status: "active",
      project_id: "proj-1",
    };
    const { client, fetchImpl } = mockCliproxy([antigravityAccount], (payload) =>
      payload.url.endsWith(":retrieveUserQuotaSummary")
        ? envelope(200, { unexpected: true })
        : envelope(200, {
            models: {
              "gemini-3-pro": {
                displayName: "Gemini 3 Pro",
                quotaInfo: { remainingFraction: 0.5, resetTime: "2026-10-16T18:00:00Z" },
              },
            },
          }),
    );

    const antigravity = findProvider(await loadProviderQuotas(client, NOW), "antigravity");

    expect(antigravity.accounts[0]?.windows[0]?.usedPercent).toBe(50);
    const urls = fetchImpl.mock.calls
      .filter(([input]) => String(input) === API_CALL_URL)
      .map(([, init]) => (JSON.parse(String((init as RequestInit).body)) as ApiCallPayload).url);
    expect(urls).toEqual([
      "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
      "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
    ]);
  });

  it("parses gemini-cli buckets using fraction or raw amount", async () => {
    const geminiAccount: CliproxyAccount = {
      id: "gemini-alice.json",
      auth_index: "idx-gemini",
      provider: "gemini-cli",
      email: "alice@example.com",
      status: "active",
      project_id: "proj-1",
    };
    const { client } = mockCliproxy([geminiAccount], () =>
      envelope(200, {
        buckets: [
          {
            modelId: "gemini-2.5-pro",
            remainingFraction: 0.4,
            resetTime: "2026-10-16T18:00:00Z",
          },
          { modelId: "gemini-2.5-flash", tokenType: "input", remainingAmount: "1200" },
        ],
      }),
    );

    const gemini = findProvider(await loadProviderQuotas(client, NOW), "gemini");

    expect(gemini.status).toBe("ok");
    expect(gemini.accounts[0]?.windows).toEqual([
      {
        label: "gemini-2.5-pro",
        usedPercent: 60,
        remainingPercent: 40,
        resetsAt: Date.parse("2026-10-16T18:00:00Z"),
      },
      {
        label: "gemini-2.5-flash input",
        usedPercent: null,
        remainingPercent: null,
        resetsAt: null,
        note: "remaining 1200",
      },
    ]);
  });

  it("reports gemini as no_account when CLIProxy lists zero gemini accounts", async () => {
    const { client, fetchImpl } = mockCliproxy([claudeAccount], () => envelope(200, {}));

    const section = await loadProviderQuotas(client, NOW);
    const gemini = findProvider(section, "gemini");

    expect(gemini).toEqual({ provider: "gemini", status: "no_account", accounts: [] });
    expect(apiCallCount(fetchImpl)).toBe(1);
  });

  it("reports unexpected gemini response shapes as error without throwing", async () => {
    const geminiAccount: CliproxyAccount = {
      id: "gemini-alice.json",
      auth_index: "idx-gemini",
      provider: "gemini",
      status: "active",
    };
    const { client } = mockCliproxy([geminiAccount], () => envelope(200, { buckets: "nope" }));

    const gemini = findProvider(await loadProviderQuotas(client, NOW), "gemini");

    expect(gemini.status).toBe("error");
    expect(gemini.accounts[0]).toMatchObject({
      status: "error",
      message: "unexpected response shape",
    });
  });

  it("reports all-disabled kimi with the account status message and masked email", async () => {
    const kimiAccount: CliproxyAccount = {
      id: "kimi-bob.json",
      auth_index: "idx-kimi",
      provider: "kimi",
      email: "bob@example.com",
      status: "error",
      status_message: "invalid grant for bob@example.com",
      disabled: true,
    };
    const { client, fetchImpl } = mockCliproxy([kimiAccount], () => envelope(200, {}));

    const kimi = findProvider(await loadProviderQuotas(client, NOW), "kimi");

    expect(kimi).toEqual({
      provider: "kimi",
      status: "all_disabled",
      accounts: [
        {
          accountLabel: "bo***@example.com",
          status: "all_disabled",
          message: "invalid grant for bo***@example.com",
          windows: [],
        },
      ],
    });
    expect(apiCallCount(fetchImpl)).toBe(0);
  });

  it("reports unknown kimi format as ok with a note instead of crashing", async () => {
    const kimiAccount: CliproxyAccount = {
      id: "kimi-alice.json",
      auth_index: "idx-kimi",
      provider: "kimi",
      status: "active",
    };
    const { client } = mockCliproxy([kimiAccount], () => envelope(200, { foo: 1 }));

    const kimi = findProvider(await loadProviderQuotas(client, NOW), "kimi");

    expect(kimi.status).toBe("ok");
    expect(kimi.accounts[0]).toEqual({
      accountLabel: "account",
      status: "ok",
      message: "usage available, format unknown",
      windows: [],
    });
  });

  it("parses nested xai usage with lenient defaults", async () => {
    const xaiAccount: CliproxyAccount = {
      id: "xai.json",
      auth_index: "idx-xai",
      provider: "xai",
      status: "active",
    };
    const { client } = mockCliproxy([xaiAccount], () =>
      envelope(200, { usage: { limit: 100, remaining: 25 } }),
    );

    const xai = findProvider(await loadProviderQuotas(client, NOW), "xai");

    expect(xai.accounts[0]?.windows).toEqual([
      {
        label: "usage",
        usedPercent: 75,
        remainingPercent: 25,
        resetsAt: null,
      },
    ]);
  });

  it("maps api-call 429 to limited and other HTTP codes to error", async () => {
    const { client } = mockCliproxy([claudeAccount, codexAccount], (payload) =>
      payload.url.includes("anthropic") ? envelope(429, "slow down") : envelope(500, "boom"),
    );

    const section = await loadProviderQuotas(client, NOW);

    expect(findProvider(section, "claude")).toMatchObject({
      status: "limited",
      accounts: [{ status: "limited", message: "HTTP 429", windows: [] }],
    });
    expect(findProvider(section, "codex")).toMatchObject({
      status: "error",
      accounts: [{ status: "error", message: "HTTP 500", windows: [] }],
    });
  });

  it("reports a non-JSON provider body as error without throwing", async () => {
    const { client } = mockCliproxy([claudeAccount], () => envelope(200, "<html>oops</html>"));

    const claude = findProvider(await loadProviderQuotas(client, NOW), "claude");

    expect(claude.status).toBe("error");
    expect(claude.accounts[0]).toMatchObject({ status: "error", message: "invalid JSON response" });
  });

  it("returns auth_rejected on 401 without retrying and keeps the rejection cached", async () => {
    const { client, fetchImpl } = mockCliproxy(
      [claudeAccount],
      () => new Response("", { status: 401 }),
    );

    const first = await loadProviderQuotas(client, NOW);
    const second = await loadProviderQuotas(client, NOW + 1_000);

    expect(first).toEqual({ status: "auth_rejected", providers: [], fetchedAt: NOW });
    expect(second.status).toBe("auth_rejected");
    expect(apiCallCount(fetchImpl)).toBe(1);
  });

  it("returns unreachable when auth-files cannot be read", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
    const client = new CliproxyManagementClient(BASE_URL, KEY, fetchImpl);

    const section = await loadProviderQuotas(client, NOW);

    expect(section).toEqual({ status: "unreachable", providers: [], fetchedAt: NOW });
  });

  it("caches per-account results for 120s without repeating api-calls", async () => {
    const { client, fetchImpl } = mockCliproxy([claudeAccount], () =>
      envelope(200, { five_hour: { utilization: 10, resets_at: null } }),
    );

    await loadProviderQuotas(client, NOW);
    const second = await loadProviderQuotas(client, NOW + 60_000);

    expect(apiCallCount(fetchImpl)).toBe(1);
    expect(findProvider(second, "claude").accounts[0]?.windows[0]?.usedPercent).toBe(10);
  });

  it("limits api-calls to 2 in flight at a time", async () => {
    const accounts: CliproxyAccount[] = Array.from({ length: 5 }, (_, index) => ({
      id: `claude-${index}.json`,
      auth_index: `idx-${index}`,
      provider: "claude",
      status: "active",
    }));
    let inFlight = 0;
    let maxInFlight = 0;
    const { client } = mockCliproxy(accounts, async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return envelope(200, { five_hour: { utilization: 1, resets_at: null } });
    });

    const claude = findProvider(await loadProviderQuotas(client, NOW), "claude");

    expect(claude.accounts).toHaveLength(5);
    expect(maxInFlight).toBe(2);
  });

  it("reports an account without auth_index as error", async () => {
    const { client, fetchImpl } = mockCliproxy(
      [{ id: "claude-x.json", provider: "claude", status: "active" }],
      () => envelope(200, {}),
    );

    const claude = findProvider(await loadProviderQuotas(client, NOW), "claude");

    expect(claude.accounts[0]).toMatchObject({ status: "error", message: "missing auth_index" });
    expect(apiCallCount(fetchImpl)).toBe(0);
  });

  it("never leaks emails, user ids, the management key or the token placeholder", async () => {
    const { client } = mockCliproxy([claudeAccount, codexAccount], (payload) =>
      payload.url.includes("anthropic")
        ? envelope(200, { five_hour: { utilization: 5, resets_at: null } })
        : envelope(200, {
            plan_type: "plus",
            user_id: "user-xyz",
            email: "alice@example.com",
            rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 18000 } },
          }),
    );

    const section = await loadProviderQuotas(client, NOW);
    const rendered = JSON.stringify(section);

    expect(rendered).not.toContain("alice@example.com");
    expect(rendered).not.toContain("user-xyz");
    expect(rendered).not.toContain(KEY);
    expect(rendered).not.toContain("$TOKEN$");
    expect(rendered).toContain("al***@example.com");
  });
});

describe("pickWorstWindow and isProviderExhausted", () => {
  const window = (label: string, remainingPercent: number | null) => ({
    label,
    usedPercent: remainingPercent === null ? null : 100 - remainingPercent,
    remainingPercent,
    resetsAt: null,
  });

  it("picks the window with the least remaining capacity across ok accounts", () => {
    const quota: ProviderQuota = {
      provider: "claude",
      status: "ok",
      accounts: [
        { accountLabel: "a", status: "ok", windows: [window("5h", 65), window("7d", 23)] },
        { accountLabel: "b", status: "ok", windows: [window("5h", 40)] },
        { accountLabel: "c", status: "error", message: "HTTP 500", windows: [window("5h", 1)] },
      ],
    };

    expect(pickWorstWindow(quota)).toEqual(window("7d", 23));
    expect(pickWorstWindow({ provider: "xai", status: "no_account", accounts: [] })).toBeNull();
  });

  it("flags exhaustion at 2% remaining or a limited account only", () => {
    const base = (
      windows: ReturnType<typeof window>[],
      status: "ok" | "limited" = "ok",
    ): ProviderQuota => ({
      provider: "claude",
      status,
      accounts: [{ accountLabel: "a", status, windows }],
    });

    expect(isProviderExhausted(base([window("5h", 2)]))).toBe(true);
    expect(isProviderExhausted(base([window("5h", 3)]))).toBe(false);
    expect(isProviderExhausted(base([], "limited"))).toBe(true);
  });
});
