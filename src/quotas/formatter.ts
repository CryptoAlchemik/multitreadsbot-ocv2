import { esc } from "../devops/formatter.js";
import { t } from "../i18n/index.js";
import type { CliproxySection, QuotaHit, UsageReport } from "./types.js";

const MAX_MESSAGE_LENGTH = 4000;
const MAX_LISTED = 10;
const MAX_HIT_MESSAGE_LENGTH = 120;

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
    "",
    t("quotas.footer"),
  ];
  return joinWithinLimit(lines);
}
