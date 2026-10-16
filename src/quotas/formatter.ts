import { esc } from "../devops/formatter.js";
import { t } from "../i18n/index.js";
import type {
  AccountQuota,
  CliproxySection,
  ProviderQuota,
  ProviderQuotaStatus,
  ProviderQuotasSection,
  QuotaHit,
  QuotaWindow,
  UsageReport,
} from "./types.js";

const MAX_MESSAGE_LENGTH = 4000;
const MAX_LISTED = 10;
const MAX_HIT_MESSAGE_LENGTH = 120;
const ANTIGRAVITY_MAX_WINDOWS = 8;
const QUOTA_STATUS_ICON: Record<ProviderQuotaStatus, string> = {
  ok: "✅",
  limited: "⛔",
  error: "⚠️",
  no_account: "❔",
  all_disabled: "⛔",
};

/** Human-readable token count: 12.3M, 456k, 789. */
export function formatCount(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return String(value);
}

function formatTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function projectName(directory: string): string {
  return directory.split(/[\\/]/).filter(Boolean).pop() ?? directory;
}

function formatHitLine(hit: QuotaHit): string {
  const message = hit.lastMessage.replace(/\s+/g, " ").trim();
  const trimmed =
    message.length > MAX_HIT_MESSAGE_LENGTH
      ? `${message.slice(0, MAX_HIT_MESSAGE_LENGTH - 1)}…`
      : message;
  return t("quotas.hit_line", {
    provider: esc(hit.provider),
    model: esc(hit.model),
    count: hit.count,
    lastAt: esc(formatTime(hit.lastAt)),
    message: esc(trimmed || "-"),
  });
}

function formatModelSection(report: UsageReport): string[] {
  if (report.byModel.length === 0) {
    return [t("quotas.empty")];
  }
  const lines = [t("quotas.by_model_title")];
  for (const model of report.byModel.slice(0, MAX_LISTED)) {
    lines.push(
      t("quotas.model_line", {
        provider: esc(model.provider),
        model: esc(model.model),
        total: formatCount(model.total),
        input: formatCount(model.input),
        output: formatCount(model.output),
        cacheRead: formatCount(model.cacheRead),
        messages: model.messages,
        quota: model.quotaErrors > 0 ? t("quotas.quota_flag", { count: model.quotaErrors }) : "",
      }),
    );
  }
  return lines;
}

function formatProjectSection(report: UsageReport): string[] {
  if (report.byProject.length === 0) {
    return [];
  }
  const lines = ["", t("quotas.by_project_title")];
  for (const project of report.byProject.slice(0, MAX_LISTED)) {
    lines.push(
      t("quotas.project_line", {
        project: esc(projectName(project.directory)),
        total: formatCount(project.total),
        messages: project.messages,
      }),
    );
  }
  return lines;
}

function formatQuotaSection(report: UsageReport): string[] {
  const lines = ["", t("quotas.hits_title")];
  if (report.quotaHits.length === 0) {
    lines.push(t("quotas.hits_none"));
    return lines;
  }
  for (const hit of report.quotaHits.slice(0, MAX_LISTED)) {
    lines.push(formatHitLine(hit));
  }
  return lines;
}

function formatCliproxySection(section: CliproxySection): string[] {
  const lines = ["", t("quotas.cliproxy_title")];
  switch (section.status) {
    case "disabled":
      lines.push(t("quotas.cliproxy_disabled"));
      return lines;
    case "rejected":
      lines.push(t("quotas.cliproxy_rejected"));
      return lines;
    case "error":
      lines.push(t("quotas.cliproxy_error"));
      return lines;
    case "ok":
      break;
  }
  if (section.providers.length === 0) {
    lines.push(t("quotas.cliproxy_no_accounts"));
    return lines;
  }
  for (const provider of section.providers) {
    lines.push(
      t("quotas.cliproxy_provider_line", {
        provider: esc(provider.provider),
        total: provider.total,
        active: provider.active,
        unavailable: provider.unavailable,
        disabled: provider.disabled,
        success: provider.success,
        failed: provider.failed,
      }),
    );
    for (const account of provider.unavailableAccounts.slice(0, MAX_LISTED)) {
      const retry = account.nextRetryAt
        ? t("quotas.cliproxy_retry", { time: esc(formatTime(account.nextRetryAt)) })
        : "";
      lines.push(
        t("quotas.cliproxy_unavailable_line", {
          label: esc(account.label),
          status: esc(account.status),
          message: esc(account.statusMessage || "-"),
          retry,
        }),
      );
    }
  }
  return lines;
}

/** Compact "2h 10m" / "3d 4h" countdown; `now` is the section fetch time so the report is self-consistent. */
function formatResetIn(resetsAt: number, now: number): string {
  const totalMinutes = Math.ceil((resetsAt - now) / 60_000);
  if (totalMinutes <= 0) {
    return t("quotas.duration_now");
  }
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(t("quotas.duration_days", { count: days }));
  }
  if (hours > 0) {
    parts.push(t("quotas.duration_hours", { count: hours }));
  }
  if (days === 0 && minutes > 0) {
    parts.push(t("quotas.duration_minutes", { count: minutes }));
  }
  return parts.join(" ");
}

function formatWindowLine(window: QuotaWindow, now: number): string {
  if (window.usedPercent === null) {
    return t("quotas.window_note", { label: esc(window.label), note: esc(window.note ?? "-") });
  }
  const reset =
    window.resetsAt === null
      ? ""
      : t("quotas.window_reset", { duration: formatResetIn(window.resetsAt, now) });
  return t("quotas.window_line", {
    label: esc(window.label),
    used: window.usedPercent,
    reset,
  });
}

function formatAccountLine(account: AccountQuota): string {
  return t("quotas.account_line", {
    icon: QUOTA_STATUS_ICON[account.status],
    label: esc(account.accountLabel),
    message: account.message ? t("quotas.account_message", { message: esc(account.message) }) : "",
  });
}

function formatWindowLines(provider: string, windows: QuotaWindow[], now: number): string[] {
  const ordered =
    provider === "antigravity"
      ? [...windows].sort((a, b) => (a.remainingPercent ?? 101) - (b.remainingPercent ?? 101))
      : windows;
  const shownCount = provider === "antigravity" ? ANTIGRAVITY_MAX_WINDOWS : ordered.length;
  const lines = ordered.slice(0, shownCount).map((window) => formatWindowLine(window, now));
  const hidden = ordered.slice(shownCount);
  if (hidden.length > 0) {
    const allFull = hidden.every((window) => window.remainingPercent === 100);
    lines.push(
      allFull
        ? t("quotas.window_more_full", { count: hidden.length })
        : t("quotas.window_more", { count: hidden.length }),
    );
  }
  return lines;
}

function formatProviderQuotaLines(quota: ProviderQuota, now: number): string[] {
  const icon = QUOTA_STATUS_ICON[quota.status];
  const provider = esc(quota.provider);
  if (quota.status === "no_account") {
    return [
      t("quotas.provider_status_line", {
        icon,
        provider,
        message: t("quotas.provider_no_account"),
      }),
    ];
  }
  if (quota.status === "all_disabled" || quota.status === "error") {
    const message =
      quota.status === "all_disabled"
        ? t("quotas.provider_all_disabled")
        : t("quotas.provider_unavailable");
    return [
      t("quotas.provider_status_line", { icon, provider, message }),
      ...quota.accounts.map(formatAccountLine),
    ];
  }
  const plan = quota.accounts.find((account) => account.plan)?.plan;
  const lines = [
    t("quotas.provider_header", {
      icon,
      provider,
      plan: plan ? t("quotas.plan", { plan: esc(plan) }) : "",
    }),
  ];
  for (const account of quota.accounts) {
    if (quota.accounts.length > 1 || account.status !== "ok" || account.message) {
      lines.push(formatAccountLine(account));
    }
    lines.push(...formatWindowLines(quota.provider, account.windows, now));
  }
  return lines;
}

function formatProviderQuotasSection(section: ProviderQuotasSection | undefined): string[] {
  if (!section || section.status === "disabled") {
    return [];
  }
  const lines = ["", t("quotas.providers_title")];
  if (section.status === "auth_rejected") {
    lines.push(t("quotas.providers_rejected"));
    return lines;
  }
  if (section.status === "unreachable") {
    lines.push(t("quotas.providers_unreachable"));
    return lines;
  }
  for (const quota of section.providers) {
    lines.push(...formatProviderQuotaLines(quota, section.fetchedAt));
  }
  return lines;
}

/** Joins lines in order and stops before the Telegram limit, dropping whole lines only. */
function joinWithinLimit(lines: string[]): string {
  const out: string[] = [];
  let length = 0;
  for (const line of lines) {
    const next = length + line.length + (out.length > 0 ? 1 : 0);
    if (next > MAX_MESSAGE_LENGTH - t("quotas.truncated").length - 1) {
      out.push(t("quotas.truncated"));
      break;
    }
    out.push(line);
    length = next;
  }
  return out.join("\n");
}

/** Renders the Telegram HTML quota report for one time window. */
export function renderQuotasReport(
  report: UsageReport,
  windowLabel: string,
  cliproxy: CliproxySection,
  providerQuotas?: ProviderQuotasSection,
): string {
  const lines = [
    t("quotas.title", { window: esc(windowLabel) }),
    t("quotas.totals", {
      total: formatCount(report.totals.total),
      input: formatCount(report.totals.input),
      output: formatCount(report.totals.output),
      messages: report.totals.messages,
      quotaErrors: report.totals.quotaErrors,
    }),
    "",
    ...formatModelSection(report),
    ...formatProjectSection(report),
    ...formatQuotaSection(report),
    ...formatCliproxySection(cliproxy),
    ...formatProviderQuotasSection(providerQuotas),
    "",
    t("quotas.footer"),
  ];
  return joinWithinLimit(lines);
}
