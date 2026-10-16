import { describe, it, expect } from "vitest";
import {
  buildDigest,
  DIGEST_TEXT_LIMIT,
  type OrchestratorDigestInput,
} from "../../src/orchestrator/digest.js";
import type { DevopsStatusResult } from "../../src/devops/types.js";
import type { ProviderQuota, ProviderQuotasSection, UsageReport } from "../../src/quotas/types.js";

const NOW = Date.parse("2026-10-16T12:00:00.000Z");

function makeUsage(overrides: Partial<UsageReport> = {}): UsageReport {
  return {
    since: NOW - 24 * 3_600_000,
    until: NOW,
    rows: [],
    totals: {
      messages: 10,
      input: 1000,
      output: 500,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      quotaErrors: 0,
      total: 1500,
    },
    byModel: [],
    byProject: [
      { directory: "/srv/alpha", total: 1000, messages: 6, quotaErrors: 0 },
      { directory: "/srv/beta", total: 500, messages: 4, quotaErrors: 0 },
    ],
    quotaHits: [],
    ...overrides,
  };
}

function claudeQuota(usedPercent: number, status: ProviderQuota["status"] = "ok"): ProviderQuota {
  return {
    provider: "claude",
    status: "ok",
    accounts: [
      {
        accountLabel: "ab***@domain",
        status,
        windows: [
          {
            label: "7d",
            usedPercent,
            remainingPercent: 100 - usedPercent,
            resetsAt: NOW + 2 * 3_600_000,
          },
        ],
      },
    ],
  };
}

function quotasSection(providers: ProviderQuota[]): ProviderQuotasSection {
  return { status: "ok", providers, fetchedAt: NOW };
}

function devopsStatus(overrides: Partial<DevopsStatusResult> = {}): DevopsStatusResult {
  return {
    projects: 3,
    tasks: 5,
    blocked: 0,
    watchdogConfigPresent: true,
    activeTasks: 2,
    trackedIssues: 2,
    rawOutput: "",
    ...overrides,
  };
}

function makeInput(overrides: Partial<OrchestratorDigestInput> = {}): OrchestratorDigestInput {
  return {
    usage: makeUsage(),
    providerQuotas: quotasSection([claudeQuota(20)]),
    devops: devopsStatus(),
    priorities: {},
    nowMs: NOW,
    ...overrides,
  };
}

describe("buildDigest pressure", () => {
  it("is ok below the elevated threshold", () => {
    expect(
      buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(69)]) })).pressure,
    ).toBe("ok");
  });

  it("is elevated at 70% used", () => {
    expect(
      buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(70)]) })).pressure,
    ).toBe("elevated");
  });

  it("is critical at 90% used", () => {
    expect(
      buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(90)]) })).pressure,
    ).toBe("critical");
  });

  it("is critical when a provider is limited", () => {
    const digest = buildDigest(
      makeInput({ providerQuotas: quotasSection([claudeQuota(10, "limited")]) }),
    );
    expect(digest.pressure).toBe("critical");
  });

  it("uses the worst window across providers", () => {
    const codex: ProviderQuota = { ...claudeQuota(95), provider: "codex" };
    const digest = buildDigest(
      makeInput({ providerQuotas: quotasSection([claudeQuota(20), codex]) }),
    );
    expect(digest.pressure).toBe("critical");
  });
});

describe("buildDigest alerts", () => {
  it("surfaces gemini no_account instead of skipping it", () => {
    const gemini: ProviderQuota = { provider: "gemini", status: "no_account", accounts: [] };
    const digest = buildDigest(
      makeInput({ providerQuotas: quotasSection([claudeQuota(20), gemini]) }),
    );
    expect(digest.alerts).toContain("provider gemini: no_account");
    expect(digest.text).toContain("provider gemini: no_account");
  });

  it("alerts when provider quotas are unavailable or devops status is missing", () => {
    const digest = buildDigest(makeInput({ providerQuotas: null, devops: null }));
    expect(digest.alerts).toEqual(
      expect.arrayContaining(["provider quotas unavailable", "devops status unavailable"]),
    );
  });
});

describe("buildDigest recommendations", () => {
  it("recommends moving low-priority projects when a provider is elevated", () => {
    const digest = buildDigest(
      makeInput({
        providerQuotas: quotasSection([claudeQuota(79)]),
        usage: makeUsage({
          rows: [
            {
              provider: "claude",
              model: "opus",
              directory: "/srv/beta",
              messages: 4,
              input: 1,
              output: 1,
              reasoning: 0,
              cacheRead: 0,
              cacheWrite: 0,
              quotaErrors: 0,
              lastQuotaAt: null,
            },
          ],
        }),
        priorities: { "/srv/beta": "low" },
      }),
    );
    expect(digest.recommendations).toContain(
      "claude 7d window 79% used, resets in 2h: move low-priority projects (/srv/beta) to another provider/model",
    );
  });

  it("reports paused projects that still consume tokens", () => {
    const digest = buildDigest(makeInput({ priorities: { "/srv/beta": "paused" } }));
    expect(digest.recommendations).toContain("paused projects still consuming tokens: /srv/beta");
  });

  it("does not report paused projects without token usage", () => {
    const digest = buildDigest(makeInput({ priorities: { "/srv/gone": "paused" } }));
    expect(digest.recommendations.join("\n")).not.toContain("paused projects still consuming");
  });

  it("reports provider with exhausted quota", () => {
    const digest = buildDigest(
      makeInput({ providerQuotas: quotasSection([claudeQuota(10, "limited")]) }),
    );
    expect(digest.recommendations).toContain("provider claude has no remaining quota");
  });

  it("reports active devops tasks that are not on GitHub", () => {
    const digest = buildDigest(
      makeInput({ devops: devopsStatus({ activeTasks: 5, trackedIssues: 2 }) }),
    );
    expect(digest.recommendations).toContain("3 active devops tasks not on GitHub");
  });

  it("flags a dominant project only while pressure is not ok", () => {
    const usage = makeUsage({
      byProject: [{ directory: "/srv/alpha", total: 1400, messages: 6, quotaErrors: 0 }],
      totals: { ...makeUsage().totals, total: 1500 },
    });
    const calm = buildDigest(makeInput({ usage }));
    expect(calm.recommendations.join("\n")).not.toContain("consumes");

    const hot = buildDigest(makeInput({ usage, providerQuotas: quotasSection([claudeQuota(75)]) }));
    expect(hot.recommendations).toContain(
      "project /srv/alpha consumes 93% of tokens while pressure is elevated",
    );
  });
});

describe("buildDigest signature", () => {
  it("stays the same for small token changes", () => {
    const base = buildDigest(makeInput());
    const shifted = buildDigest(
      makeInput({
        usage: makeUsage({
          totals: { ...makeUsage().totals, total: 1600 },
          byProject: [
            { directory: "/srv/alpha", total: 1100, messages: 7, quotaErrors: 0 },
            { directory: "/srv/beta", total: 500, messages: 4, quotaErrors: 0 },
          ],
        }),
      }),
    );
    expect(shifted.signature).toBe(base.signature);
    expect(base.signature).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes when a provider crosses a 10% bucket", () => {
    const base = buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(41)]) }));
    const next = buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(50)]) }));
    expect(next.signature).not.toBe(base.signature);
  });

  it("stays the same within one 10% bucket", () => {
    const base = buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(41)]) }));
    const next = buildDigest(makeInput({ providerQuotas: quotasSection([claudeQuota(49)]) }));
    expect(next.signature).toBe(base.signature);
  });

  it("changes when priorities or active task count change", () => {
    const base = buildDigest(makeInput());
    expect(buildDigest(makeInput({ priorities: { "/srv/beta": "low" } })).signature).not.toBe(
      base.signature,
    );
    expect(buildDigest(makeInput({ devops: devopsStatus({ activeTasks: 9 }) })).signature).not.toBe(
      base.signature,
    );
  });
});

describe("buildDigest text", () => {
  it("never includes emails or account ids", () => {
    const digest = buildDigest(
      makeInput({
        providerQuotas: quotasSection([
          {
            provider: "codex",
            status: "ok",
            accounts: [
              {
                accountLabel: "ab***@domain",
                status: "ok",
                message: "contact leak@example.com",
                windows: [],
              },
            ],
          },
        ]),
      }),
    );
    expect(digest.text).not.toMatch(/@example\.com|leak@/);
    expect(digest.text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });

  it("caps the text length", () => {
    const manyProjects = Array.from({ length: 200 }, (_, index) => ({
      directory: `/srv/project-with-a-long-name-${index}-${"x".repeat(40)}`,
      total: 10,
      messages: 1,
      quotaErrors: 0,
    }));
    const digest = buildDigest(
      makeInput({
        usage: makeUsage({
          byProject: manyProjects,
          totals: { ...makeUsage().totals, total: 2000 },
        }),
      }),
    );
    expect(digest.text.length).toBeLessThanOrEqual(DIGEST_TEXT_LIMIT);
  });
});
