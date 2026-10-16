import { createHash } from "node:crypto";
import type { DevopsStatusResult } from "../devops/types.js";
import { isProviderExhausted, pickWorstWindow } from "../quotas/provider-quotas.js";
import type {
  ProviderQuota,
  ProviderQuotasSection,
  QuotaWindow,
  UsageReport,
} from "../quotas/types.js";
import type { OrchestratorPriorityLevel } from "./types.js";

export type OrchestratorPressure = "ok" | "elevated" | "critical";

export interface OrchestratorDigestInput {
  usage: UsageReport;
  providerQuotas: ProviderQuotasSection | null;
  devops: DevopsStatusResult | null;
  priorities: Record<string, OrchestratorPriorityLevel>;
  nowMs: number;
}

export interface OrchestratorDigest {
  /** Compact plain-text digest for the orchestrator agent, at most DIGEST_TEXT_LIMIT chars. */
  text: string;
  /** Stable hash of the coarse state; token-level changes do not alter it. */
  signature: string;
  pressure: OrchestratorPressure;
  recommendations: string[];
  alerts: string[];
}

export const DIGEST_TEXT_LIMIT = 3500;

const CRITICAL_USED_PERCENT = 90;
const ELEVATED_USED_PERCENT = 70;
const DOMINANT_TOKEN_SHARE = 0.5;
const SIGNATURE_BUCKET_PERCENT = 10;
const MAX_LISTED_PROJECTS = 10;
const PRESSURE_RANK: Record<OrchestratorPressure, number> = { ok: 0, elevated: 1, critical: 2 };
const ALERT_PROVIDER_STATUSES = new Set(["no_account", "all_disabled", "error"]);

interface ProviderAssessment {
  provider: string;
  status: ProviderQuota["status"];
  pressure: OrchestratorPressure;
  exhausted: boolean;
  window: QuotaWindow | null;
  usedPercent: number | null;
}

function pressureFromPercent(usedPercent: number | null): OrchestratorPressure {
  if (usedPercent === null) {
    return "ok";
  }
  if (usedPercent >= CRITICAL_USED_PERCENT) {
    return "critical";
  }
  if (usedPercent >= ELEVATED_USED_PERCENT) {
    return "elevated";
  }
  return "ok";
}

function windowUsedPercent(window: QuotaWindow | null): number | null {
  if (!window) {
    return null;
  }
  if (window.usedPercent !== null) {
    return window.usedPercent;
  }
  return window.remainingPercent === null ? null : 100 - window.remainingPercent;
}

function assessProvider(quota: ProviderQuota): ProviderAssessment {
  const exhausted = quota.status === "limited" || isProviderExhausted(quota);
  const window = pickWorstWindow(quota);
  const usedPercent = windowUsedPercent(window);
  return {
    provider: quota.provider,
    status: quota.status,
    pressure: exhausted ? "critical" : pressureFromPercent(usedPercent),
    exhausted,
    window,
    usedPercent,
  };
}

function formatResetsIn(resetsAt: number | null, nowMs: number): string {
  if (resetsAt === null) {
    return "";
  }
  const minutes = Math.round((resetsAt - nowMs) / 60_000);
  if (minutes <= 0) {
    return ", resets now";
  }
  if (minutes < 60) {
    return `, resets in ${minutes}m`;
  }
  return `, resets in ${Math.round(minutes / 60)}h`;
}

function isLowPriority(
  priorities: Record<string, OrchestratorPriorityLevel>,
  directory: string,
): boolean {
  const level = priorities[directory];
  return level === "low" || level === "paused";
}

function formatPercent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function buildProviderAlerts(providerQuotas: ProviderQuotasSection | null): string[] {
  const alerts: string[] = [];
  if (providerQuotas === null) {
    alerts.push("provider quotas unavailable");
  } else if (providerQuotas.status === "auth_rejected") {
    alerts.push("provider quotas: auth rejected");
  } else if (providerQuotas.status === "unreachable") {
    alerts.push("provider quotas: unreachable");
  }
  for (const quota of providerQuotas?.providers ?? []) {
    if (ALERT_PROVIDER_STATUSES.has(quota.status)) {
      alerts.push(`provider ${quota.provider}: ${quota.status}`);
    }
  }
  return alerts;
}

function buildProviderRecommendations(
  assessment: ProviderAssessment,
  input: OrchestratorDigestInput,
): string[] {
  if (assessment.pressure === "ok") {
    return [];
  }
  const lowPriorityProjects = [
    ...new Set(
      input.usage.rows
        .filter(
          (row) =>
            row.provider === assessment.provider && isLowPriority(input.priorities, row.directory),
        )
        .map((row) => row.directory),
    ),
  ];
  const projects =
    lowPriorityProjects.length > 0 ? lowPriorityProjects.join(", ") : "none marked low/paused";
  const usage =
    assessment.window && assessment.usedPercent !== null
      ? `${assessment.window.label} window ${assessment.usedPercent}% used${formatResetsIn(assessment.window.resetsAt, input.nowMs)}`
      : "quota exhausted";
  return [
    `${assessment.provider} ${usage}: move low-priority projects (${projects}) to another provider/model`,
  ];
}

function buildRecommendations(
  input: OrchestratorDigestInput,
  assessments: ProviderAssessment[],
  pressure: OrchestratorPressure,
): string[] {
  const recommendations = assessments.flatMap((assessment) =>
    assessment.exhausted
      ? [`provider ${assessment.provider} has no remaining quota`]
      : buildProviderRecommendations(assessment, input),
  );

  if (pressure !== "ok") {
    const totalTokens = input.usage.totals.total;
    for (const project of input.usage.byProject) {
      const share = totalTokens > 0 ? project.total / totalTokens : 0;
      if (share > DOMINANT_TOKEN_SHARE) {
        recommendations.push(
          `project ${project.directory} consumes ${formatPercent(share)} of tokens while pressure is ${pressure}`,
        );
      }
    }
  }

  const pausedConsuming = input.usage.byProject
    .filter((project) => project.total > 0 && input.priorities[project.directory] === "paused")
    .map((project) => project.directory);
  if (pausedConsuming.length > 0) {
    recommendations.push(`paused projects still consuming tokens: ${pausedConsuming.join(", ")}`);
  }

  const activeTasks = input.devops?.activeTasks;
  const trackedIssues = input.devops?.trackedIssues;
  if (activeTasks !== undefined && trackedIssues !== undefined && activeTasks > trackedIssues) {
    recommendations.push(`${activeTasks - trackedIssues} active devops tasks not on GitHub`);
  }

  return recommendations;
}

function buildProjectLines(input: OrchestratorDigestInput): string[] {
  const totalTokens = input.usage.totals.total;
  return [...input.usage.byProject]
    .filter((project) => project.total > 0)
    .sort((left, right) => right.total - left.total)
    .slice(0, MAX_LISTED_PROJECTS)
    .map((project) => {
      const level = input.priorities[project.directory];
      const label = level ? ` [${level}]` : "";
      const share = totalTokens > 0 ? project.total / totalTokens : 0;
      return `- ${project.directory}${label}: ${formatPercent(share)} of tokens`;
    });
}

function buildProviderLines(assessments: ProviderAssessment[], nowMs: number): string[] {
  return assessments.map((assessment) => {
    if (assessment.window && assessment.usedPercent !== null) {
      return `- ${assessment.provider}: ${assessment.pressure}, ${assessment.window.label} window ${assessment.usedPercent}% used${formatResetsIn(assessment.window.resetsAt, nowMs)}`;
    }
    return `- ${assessment.provider}: ${assessment.pressure}, status ${assessment.status}`;
  });
}

function buildDevopsLine(devops: DevopsStatusResult | null): string {
  if (!devops) {
    return "Devops: status unavailable";
  }
  const parts = [
    `projects ${devops.projects}`,
    `tasks ${devops.tasks}`,
    `blocked ${devops.blocked}`,
    `active ${devops.activeTasks ?? "unknown"}`,
    `tracked issues ${devops.trackedIssues ?? "unknown"}`,
  ];
  return `Devops: ${parts.join(", ")}`;
}

function buildText(
  input: OrchestratorDigestInput,
  pressure: OrchestratorPressure,
  assessments: ProviderAssessment[],
  alerts: string[],
): string {
  const hours = Math.round((input.usage.until - input.usage.since) / 3_600_000);
  const projectLines = buildProjectLines(input);
  const sections = [
    `Pressure: ${pressure}`,
    `Window: last ${hours}h, total tokens ${input.usage.totals.total}, quota errors ${input.usage.totals.quotaErrors}`,
    "Providers:",
    ...(assessments.length > 0
      ? buildProviderLines(assessments, input.nowMs)
      : [`- quotas: ${input.providerQuotas?.status ?? "unavailable"}`]),
    "Projects:",
    ...(projectLines.length > 0 ? projectLines : ["- none"]),
    buildDevopsLine(input.devops),
    "Alerts:",
    ...(alerts.length > 0 ? alerts.map((alert) => `- ${alert}`) : ["- none"]),
  ];
  const text = sections.join("\n");
  return text.length > DIGEST_TEXT_LIMIT ? `${text.slice(0, DIGEST_TEXT_LIMIT - 4)}\n...` : text;
}

function buildSignature(
  input: OrchestratorDigestInput,
  assessments: ProviderAssessment[],
  alerts: string[],
): string {
  const state = {
    providers: assessments
      .map((assessment) => [
        assessment.provider,
        assessment.pressure,
        assessment.usedPercent === null
          ? null
          : Math.floor(assessment.usedPercent / SIGNATURE_BUCKET_PERCENT) *
            SIGNATURE_BUCKET_PERCENT,
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    alerts: [...alerts].sort(),
    activeTasks: input.devops?.activeTasks ?? null,
    priorities: Object.entries(input.priorities).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  };
  return createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 16);
}

export function buildDigest(input: OrchestratorDigestInput): OrchestratorDigest {
  const assessments = (input.providerQuotas?.providers ?? []).map(assessProvider);
  const alerts = buildProviderAlerts(input.providerQuotas);
  if (input.devops === null) {
    alerts.push("devops status unavailable");
  }
  const pressure = assessments.reduce<OrchestratorPressure>(
    (worst, assessment) =>
      PRESSURE_RANK[assessment.pressure] > PRESSURE_RANK[worst] ? assessment.pressure : worst,
    "ok",
  );

  return {
    text: buildText(input, pressure, assessments, alerts),
    signature: buildSignature(input, assessments, alerts),
    pressure,
    recommendations: buildRecommendations(input, assessments, pressure),
    alerts,
  };
}
