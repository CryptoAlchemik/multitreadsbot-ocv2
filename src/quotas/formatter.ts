import { esc } from "../devops/formatter.js";
import { t } from "../i18n/index.js";
import type {
  CliproxySection,
  ProviderQuota,
  ProviderQuotasSection,
  QuotaHit,
  QuotaWindow,
  UsageReport,
} from "./types.js";

const MAX_MESSAGE_LENGTH = 4000;
const MAX_LISTED = 5;
const MAX_HIT_MESSAGE_LENGTH = 120;
const BAR_WIDTH = 10;
const MAX_LABEL_WIDTH = 14;
const GEMINI_GROUP = "Gemini";
const CLAUDE_GPT_GROUP = "Claude / GPT";
const ANTIGRAVITY_GROUP_ORDER = [GEMINI_GROUP, CLAUDE_GPT_GROUP];

/** One progress bar row: a quota window, or a group of windows that share one limit. */
interface QuotaBar {
  label: string;
  usedPercent: number | null;
  resetsAt: number | null;
  note?: string;
}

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

function quotaFlag(count: number): string {
  return count > 0 ? t("quotas.quota_flag", { count }) : "";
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
        messages: model.messages,
        quota: quotaFlag(model.quotaErrors),
      }),
    );
  }
  return lines;
}

function formatProjectSection(report: UsageReport): string[] {
  if (report.byProject.length === 0) {
    return [];
  }
  const lines = [t("quotas.by_project_title")];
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

function formatHitsSection(report: UsageReport): string[] {
  if (report.quotaHits.length === 0) {
    return [];
  }
  return [t("quotas.hits_title"), ...report.quotaHits.slice(0, MAX_LISTED).map(formatHitLine)];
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

function renderBar(usedPercent: number): string {
  const used = Math.min(100, Math.max(0, usedPercent));
  const rounded = Math.round((used / 100) * BAR_WIDTH);
  const filled = used > 0 ? Math.max(1, rounded) : 0;
  return "█".repeat(filled) + "░".repeat(BAR_WIDTH - filled);
}

/** Antigravity models of one family share a limit, so they collapse into a single bar. */
function antigravityGroup(label: string): string | null {
  if (/^(tab_|chat_)/i.test(label)) {
    return null;
  }
  if (/gemini/i.test(label)) {
    return GEMINI_GROUP;
  }
  if (/claude|gpt/i.test(label)) {
    return CLAUDE_GPT_GROUP;
  }
  return label;
}

function pickReset(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

function toBar(window: QuotaWindow): QuotaBar {
  return {
    label: window.label,
    usedPercent: window.usedPercent,
    resetsAt: window.resetsAt,
    note: window.note,
  };
}

function antigravityBars(windows: QuotaWindow[]): QuotaBar[] {
  const groups = new Map<string, QuotaWindow[]>();
  for (const window of windows) {
    const group = antigravityGroup(window.label);
    if (group === null || window.usedPercent === null) {
      continue;
    }
    groups.set(group, [...(groups.get(group) ?? []), window]);
  }
  const bars = [...groups.entries()].map(([label, members]) => ({
    label,
    usedPercent: Math.max(...members.map((member) => member.usedPercent ?? 0)),
    resetsAt: pickReset(members.map((member) => member.resetsAt)),
  }));
  const rank = (label: string): number => {
    const index = ANTIGRAVITY_GROUP_ORDER.indexOf(label);
    return index === -1 ? ANTIGRAVITY_GROUP_ORDER.length : index;
  };
  return bars.sort((a, b) => rank(a.label) - rank(b.label));
}

/** Merges the bars of several enabled accounts: average use, earliest reset. */
function mergeBars(perAccount: QuotaBar[][]): QuotaBar[] {
  const merged = new Map<string, QuotaBar[]>();
  for (const bars of perAccount) {
    for (const bar of bars) {
      merged.set(bar.label, [...(merged.get(bar.label) ?? []), bar]);
    }
  }
  return [...merged.entries()].map(([label, members]) => {
    const used = members
      .map((member) => member.usedPercent)
      .filter((value): value is number => value !== null);
    return {
      label,
      usedPercent:
        used.length > 0
          ? Math.round(used.reduce((sum, value) => sum + value, 0) / used.length)
          : null,
      resetsAt: pickReset(members.map((member) => member.resetsAt)),
      note: members.find((member) => member.note)?.note,
    };
  });
}

function providerBars(quota: ProviderQuota): QuotaBar[] {
  const usable = quota.accounts.filter(
    (account) => account.status === "ok" || account.status === "limited",
  );
  return mergeBars(
    usable.map((account) =>
      quota.provider === "antigravity"
        ? antigravityBars(account.windows)
        : account.windows.map(toBar),
    ),
  );
}

function formatBarLine(bar: QuotaBar, labelWidth: number, now: number): string {
  if (bar.usedPercent === null) {
    return t("quotas.window_note", { label: esc(bar.label), note: esc(bar.note ?? "-") });
  }
  const label = bar.label.padEnd(labelWidth);
  const reset =
    bar.resetsAt === null
      ? ""
      : t("quotas.window_reset", { duration: formatResetIn(bar.resetsAt, now) });
  return t("quotas.window_line", {
    label: esc(label),
    bar: renderBar(bar.usedPercent),
    used: String(bar.usedPercent).padStart(3),
    reset,
  });
}

/** Enabled accounts: CLIProxy's view when available, otherwise accounts that returned quota data. */
function countEnabledAccounts(quota: ProviderQuota, cliproxy: CliproxySection): number {
  if (cliproxy.status === "ok") {
    const summary = cliproxy.providers.find((provider) => provider.provider === quota.provider);
    if (summary) {
      return Math.max(0, summary.total - summary.disabled);
    }
  }
  return quota.accounts.filter((account) => account.status !== "all_disabled").length;
}

function formatProviderQuotaLines(
  quota: ProviderQuota,
  cliproxy: CliproxySection,
  now: number,
): string[] {
  if (quota.status === "no_account" || quota.status === "all_disabled") {
    return [];
  }
  const provider = esc(quota.provider);
  if (quota.status === "error") {
    return [t("quotas.provider_unavailable_line", { provider })];
  }
  const plan = quota.accounts.find((account) => account.plan)?.plan;
  const header = t("quotas.provider_header", {
    icon: quota.status === "limited" ? "⛔ " : "",
    provider,
    plan: plan ? t("quotas.plan", { plan: esc(plan) }) : "",
    accounts: t("quotas.accounts_count", { count: countEnabledAccounts(quota, cliproxy) }),
  });
  const bars = providerBars(quota).filter((bar) => bar.usedPercent !== null);
  const labelWidth = Math.min(
    MAX_LABEL_WIDTH,
    Math.max(0, ...bars.filter((bar) => bar.usedPercent !== null).map((bar) => bar.label.length)),
  );
  return [header, ...bars.map((bar) => formatBarLine(bar, labelWidth, now))];
}

function formatProviderQuotasSection(
  section: ProviderQuotasSection | undefined,
  cliproxy: CliproxySection,
): string[] {
  if (!section || section.status === "disabled") {
    return cliproxy.status === "disabled" ? [t("quotas.cliproxy_disabled")] : [];
  }
  if (section.status === "auth_rejected") {
    return [t("quotas.providers_rejected")];
  }
  if (section.status === "unreachable") {
    return [t("quotas.providers_unreachable")];
  }
  const blocks = section.providers
    .map((quota) => formatProviderQuotaLines(quota, cliproxy, section.fetchedAt))
    .filter((block) => block.length > 0);
  if (blocks.length === 0) {
    return [t("quotas.providers_none")];
  }
  return blocks.flatMap((block, index) => (index === 0 ? block : ["", ...block]));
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

/** Renders the Telegram HTML quota report: provider quota bars first, token usage below. */
export function renderQuotasReport(
  report: UsageReport,
  windowLabel: string,
  cliproxy: CliproxySection,
  providerQuotas?: ProviderQuotasSection,
): string {
  const hits = formatHitsSection(report);
  const lines = [
    t("quotas.title"),
    ...formatProviderQuotasSection(providerQuotas, cliproxy),
    "",
    t("quotas.usage_title", { window: esc(windowLabel) }),
    t("quotas.totals", {
      total: formatCount(report.totals.total),
      input: formatCount(report.totals.input),
      output: formatCount(report.totals.output),
      messages: report.totals.messages,
      quota: quotaFlag(report.totals.quotaErrors),
    }),
    ...formatModelSection(report),
    ...(report.byProject.length > 0 ? ["", ...formatProjectSection(report)] : []),
    ...(hits.length > 0 ? ["", ...hits] : []),
  ];
  return joinWithinLimit(lines);
}
