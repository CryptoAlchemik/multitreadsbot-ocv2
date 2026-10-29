import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderQuotasReport, formatCount } from "../../src/quotas/formatter.js";
import { resetRuntimeLocale, setRuntimeLocale } from "../../src/i18n/index.js";
import type {
  CliproxySection,
  ProviderQuota,
  ProviderQuotasSection,
  UsageReport,
} from "../../src/quotas/types.js";

const NOW = 1_800_000_000_000;

function buildReport(modelCount: number, projectCount: number): UsageReport {
  const byModel = Array.from({ length: modelCount }, (_, index) => ({
    provider: "cliproxy",
    model: `model-${index}`,
    total: 1_000_000 - index,
    input: 100,
    output: 200,
    cacheRead: 300,
    messages: 4,
    quotaErrors: index === 0 ? 3 : 0,
  }));
  const byProject = Array.from({ length: projectCount }, (_, index) => ({
    directory: `/srv/projects/project-${index}`,
    total: 5_000 - index,
    messages: 2,
    quotaErrors: 0,
  }));
  return {
    since: NOW - 86_400_000,
    until: NOW,
    rows: [],
    totals: {
      messages: 8,
      input: 100,
      output: 200,
      reasoning: 0,
      cacheRead: 300,
      cacheWrite: 0,
      quotaErrors: 3,
      total: 600,
    },
    byModel,
    byProject,
    quotaHits: [
      {
        provider: "cliproxy",
        model: "model-0",
        count: 3,
        lastAt: NOW - 3_600_000,
        lastMessage: "All credentials <cooling> down & waiting",
      },
    ],
  };
}

const DISABLED: CliproxySection = { status: "disabled" };

describe("renderQuotasReport", () => {
  beforeEach(() => {
    setRuntimeLocale("en");
  });

  afterEach(() => {
    resetRuntimeLocale();
  });

  it("starts with provider quotas and puts usage by project below them", () => {
    const html = renderQuotasReport(buildReport(2, 2), "24h", DISABLED, {
      status: "ok",
      fetchedAt: NOW,
      providers: [
        {
          provider: "claude",
          status: "ok",
          accounts: [
            {
              accountLabel: "ab***@example.com",
              status: "ok",
              windows: [{ label: "5h", usedPercent: 35, remainingPercent: 65, resetsAt: null }],
            },
          ],
        },
      ],
    });

    expect(html.indexOf("Provider quotas")).toBeLessThan(html.indexOf("Usage"));
    expect(html.indexOf("Usage")).toBeLessThan(html.indexOf("By model"));
    expect(html.indexOf("By model")).toBeLessThan(html.indexOf("By project"));
    expect(html).toContain("· 24h");
    expect(html).toContain("<code>cliproxy/model-0</code>");
    expect(html).toContain("project-0");
  });

  it("escapes HTML in model names", () => {
    const report = buildReport(1, 1);
    report.byModel[0] = { ...report.byModel[0], model: "<b>m&d</b>" };
    const html = renderQuotasReport(report, "24h", DISABLED);

    expect(html).toContain("&lt;b&gt;m&amp;d&lt;/b&gt;");
    expect(html).not.toContain("<b>m&d</b>");
  });

  it("shows fresh tokens and cache separately in the totals line", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED);

    expect(html).toContain("Fresh <b>600</b> tokens");
    expect(html).toContain("cache 300");
    expect(html).toContain("Provider quotas (used)");
  });

  it("never renders a quota hits block", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED);

    expect(html).not.toContain("Quota hits");
    expect(html).not.toContain("All credentials");
  });

  it("omits the quota hits block when there are none", () => {
    const report = { ...buildReport(1, 1), quotaHits: [] };
    report.totals = { ...report.totals, quotaErrors: 0 };
    report.byModel = report.byModel.map((model) => ({ ...model, quotaErrors: 0 }));

    const html = renderQuotasReport(report, "24h", DISABLED);

    expect(html).not.toContain("Quota hits");
    expect(html).not.toContain("quota hits");
  });

  it("states that provider quotas are disabled and how to enable them", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED);

    expect(html).toContain("Provider quotas are disabled");
    expect(html).toContain("CLIPROXY_MANAGEMENT_KEY");
  });

  it("stays within 4000 characters with many rows", () => {
    const html = renderQuotasReport(buildReport(50, 50), "7d", DISABLED);

    expect(html.length).toBeLessThanOrEqual(4000);
  });

  describe("provider quotas section", () => {
    const RESET_AT = NOW + (2 * 60 + 10) * 60_000;

    function providers(list: ProviderQuotasSection["providers"]): ProviderQuotasSection {
      return { status: "ok", providers: list, fetchedAt: NOW };
    }

    function cliproxyWith(provider: string, total: number, disabled: number): CliproxySection {
      return {
        status: "ok",
        providers: [
          {
            provider,
            total,
            active: total - disabled,
            unavailable: 0,
            disabled,
            success: 0,
            failed: 0,
            unavailableAccounts: [],
          },
        ],
      };
    }

    it("hides providers without an account or with every account disabled", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
          { provider: "gemini", status: "no_account", accounts: [] },
          {
            provider: "kimi",
            status: "all_disabled",
            accounts: [
              {
                accountLabel: "ka***@example.com",
                status: "all_disabled",
                message: "invalid grant",
                windows: [],
              },
            ],
          },
        ]),
      );

      expect(html).not.toContain("gemini");
      expect(html).not.toContain("kimi");
      expect(html).not.toContain("invalid grant");
      expect(html).toContain("No connected providers with live quotas");
    });

    it("renders bars with percent, countdown and the enabled account count", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        cliproxyWith("claude", 3, 1),
        providers([
          {
            provider: "claude",
            status: "ok",
            accounts: [
              {
                accountLabel: "ab***@example.com",
                plan: "Max",
                status: "ok",
                windows: [
                  { label: "5h", usedPercent: 35, remainingPercent: 65, resetsAt: RESET_AT },
                  {
                    label: "7d",
                    usedPercent: 77,
                    remainingPercent: 23,
                    resetsAt: NOW + (3 * 24 + 4) * 3_600_000,
                  },
                ],
              },
            ],
          },
        ]),
      );

      expect(html).toContain("<b>claude</b> (Max) · 2 acc.");
      expect(html).toContain("5h ");
      expect(html).toContain("████");
      expect(html).toMatch(/5h\s+█{4}░{6}\s+35%<\/code> · resets in 2h 10m/);
      expect(html).toMatch(/7d\s+█{8}░{2}\s+77%<\/code> · resets in 3d 4h/);
      expect(html).not.toContain("ab***@example.com");
    });

    it("never renders account labels", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
          {
            provider: "codex",
            status: "ok",
            accounts: [
              {
                accountLabel: "jo***@corp.example",
                plan: "plus",
                status: "ok",
                windows: [{ label: "5h", usedPercent: 10, remainingPercent: 90, resetsAt: null }],
              },
            ],
          },
        ]),
      );

      expect(html).toContain("<b>codex</b> (plus)");
      expect(html).not.toContain("corp.example");
    });

    it("collapses antigravity gemini models into one bar and keeps other groups", () => {
      const window = (label: string, usedPercent: number) => ({
        label,
        usedPercent,
        remainingPercent: 100 - usedPercent,
        resetsAt: RESET_AT,
      });
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
          {
            provider: "antigravity",
            status: "ok",
            accounts: [
              {
                accountLabel: "ab***@example.com",
                status: "ok",
                windows: [
                  window("Gemini 3 Flash", 11),
                  window("Gemini 2.5 Pro", 11),
                  window("Gemini 3.5 Flash Lite", 11),
                  window("Claude Opus 5.5 (High)", 40),
                  window("GPT-OSS 120B (Medium)", 40),
                  window("Aragon Pro", 5),
                  window("tab_flash_lite_preview", 0),
                  window("chat_20706", 0),
                ],
              },
            ],
          },
        ]),
      );

      expect(html.match(/Gemini/g)).toHaveLength(1);
      expect(html).toMatch(/Gemini\s+█░{9}\s+11%/);
      expect(html).toMatch(/Claude \/ GPT\s+/);
      expect(html).toMatch(/Aragon Pro\s+█░{9}\s+5%/);
      expect(html).not.toContain("Gemini 3 Flash");
      expect(html).not.toContain("Opus");
      expect(html).not.toContain("tab_flash");
      expect(html).not.toContain("chat_20706");
    });

    it("skips disabled accounts when building bars", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
          {
            provider: "claude",
            status: "ok",
            accounts: [
              {
                accountLabel: "ok***@example.com",
                status: "ok",
                windows: [{ label: "5h", usedPercent: 20, remainingPercent: 80, resetsAt: null }],
              },
              { accountLabel: "off***@example.com", status: "all_disabled", windows: [] },
            ],
          },
        ]),
      );

      expect(html).toContain("20%");
      expect(html).toContain("· 1 acc.");
    });

    it("keeps the rendered report within 4000 characters with many providers", () => {
      const many: ProviderQuota[] = Array.from({ length: 6 }, (_, index) => ({
        provider: `provider-${index}`,
        status: "ok",
        accounts: [
          {
            accountLabel: `ab***${index}@example.com`,
            status: "ok" as const,
            windows: Array.from({ length: 8 }, (___, window) => ({
              label: `w${window}`,
              usedPercent: 50,
              remainingPercent: 50,
              resetsAt: RESET_AT,
            })),
          },
        ],
      }));

      const html = renderQuotasReport(buildReport(50, 50), "7d", DISABLED, providers(many));

      expect(html.length).toBeLessThanOrEqual(4000);
    });

    it("shows a status line when the section is unreachable", () => {
      const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED, {
        status: "unreachable",
        providers: [],
        fetchedAt: NOW,
      });

      expect(html).toContain("Provider quotas unavailable right now");
    });
  });

  it("formats large token counts in human-readable form", () => {
    expect(formatCount(12_345_678)).toBe("12.3M");
    expect(formatCount(456_000)).toBe("456k");
    expect(formatCount(789)).toBe("789");
  });
});
