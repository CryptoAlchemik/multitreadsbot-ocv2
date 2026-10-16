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

  it("shows model, project, quota hits and the window header", () => {
    const html = renderQuotasReport(buildReport(2, 2), "24h", DISABLED);

    expect(html).toContain("window 24h");
    expect(html).toContain("<code>cliproxy/model-0</code>");
    expect(html).toContain("⚠ 3 quota hits");
    expect(html).toContain("project-0");
    expect(html).toContain("/quotas 1h");
    expect(html).toContain("/quotas 7d");
  });

  it("escapes HTML in quota hit messages", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED);

    expect(html).toContain("All credentials &lt;cooling&gt; down &amp; waiting");
    expect(html).not.toContain("<cooling>");
  });

  it("states that the account section is disabled and how to enable it", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", DISABLED);

    expect(html).toContain("Account section disabled");
    expect(html).toContain("CLIPROXY_MANAGEMENT_KEY");
  });

  it("renders provider account rows and unavailable accounts when enabled", () => {
    const html = renderQuotasReport(buildReport(1, 1), "24h", {
      status: "ok",
      providers: [
        {
          provider: "claude",
          total: 2,
          active: 1,
          unavailable: 1,
          disabled: 0,
          success: 10,
          failed: 4,
          unavailableAccounts: [
            {
              label: "user@example.com",
              status: "error",
              statusMessage: "quota exceeded",
              nextRetryAt: NOW,
            },
          ],
        },
      ],
    });

    expect(html).toContain("<b>claude</b>: 2 accounts");
    expect(html).toContain("user@example.com [error] quota exceeded");
  });

  it("stays within 4000 characters with many rows", () => {
    const longProviders: CliproxySection = {
      status: "ok",
      providers: Array.from({ length: 10 }, (_, index) => ({
        provider: `provider-${index}`,
        total: 20,
        active: 0,
        unavailable: 20,
        disabled: 0,
        success: 0,
        failed: 0,
        unavailableAccounts: Array.from({ length: 20 }, (__, account) => ({
          label: `account-${account}@example.com`,
          status: "error",
          statusMessage: "x".repeat(80),
          nextRetryAt: NOW,
        })),
      })),
    };

    const html = renderQuotasReport(buildReport(50, 50), "7d", longProviders);

    expect(html.length).toBeLessThanOrEqual(4000);
    expect(html).toContain("...[truncated]");
  });

  describe("provider quotas section", () => {
    const RESET_AT = NOW + (2 * 60 + 10) * 60_000;

    function providers(list: ProviderQuotasSection["providers"]): ProviderQuotasSection {
      return { status: "ok", providers: list, fetchedAt: NOW };
    }

    it("renders the gemini no_account line instead of hiding the provider", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([{ provider: "gemini", status: "no_account", accounts: [] }]),
      );

      expect(html).toContain("Provider quotas");
      expect(html).toContain("❔ <b>gemini</b>: no account loaded in CLIProxy");
    });

    it("renders claude windows with used percent and countdown", () => {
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

      expect(html).toContain("✅ <b>claude</b> (Max)");
      expect(html).toContain("5h 35% used · resets in 2h 10m");
      expect(html).toContain("7d 77% used · resets in 3d 4h");
    });

    it("never renders PII: raw emails or user ids from the account are absent", () => {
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

      expect(html).toContain("✅ <b>codex</b> (plus)");
      expect(html).not.toContain("john.doe@corp.example");
      expect(html).not.toContain("user-secret-id");
    });

    it("groups antigravity to the lowest models and summarises the rest at 100%", () => {
      const windows = Array.from({ length: 12 }, (_, index) => ({
        label: `model-${index}`,
        usedPercent: index < 3 ? 90 - index : 0,
        remainingPercent: index < 3 ? 10 + index : 100,
        resetsAt: RESET_AT,
      }));
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
          {
            provider: "antigravity",
            status: "ok",
            accounts: [{ accountLabel: "ab***@example.com", status: "ok", windows }],
          },
        ]),
      );

      expect(html).toContain("model-0 90% used");
      expect(html).toContain("model-2 88% used");
      expect(html).not.toContain("model-9");
      expect(html).toContain("+4 more at 100%");
      expect(html.indexOf("model-0")).toBeLessThan(html.indexOf("model-2"));
    });

    it("renders kimi all_disabled with the account status message", () => {
      const html = renderQuotasReport(
        buildReport(1, 1),
        "24h",
        DISABLED,
        providers([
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

      expect(html).toContain("⛔ <b>kimi</b>: all accounts disabled");
      expect(html).toContain("invalid grant");
    });

    it("keeps the rendered report within 4096 characters with many providers", () => {
      const many: ProviderQuota[] = Array.from({ length: 6 }, (_, index) => ({
        provider: `provider-${index}`,
        status: "ok",
        accounts: Array.from({ length: 10 }, (__, account) => ({
          accountLabel: `ab***${account}@example.com`,
          status: "ok" as const,
          message: "x".repeat(100),
          windows: Array.from({ length: 8 }, (___, window) => ({
            label: `w${window}`,
            usedPercent: 50,
            remainingPercent: 50,
            resetsAt: RESET_AT,
          })),
        })),
      }));

      const html = renderQuotasReport(buildReport(50, 50), "7d", DISABLED, providers(many));

      expect(html.length).toBeLessThanOrEqual(4096);
      expect(html).toContain("...[truncated]");
    });

    it("shows a status line instead of windows when the section is unreachable", () => {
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
