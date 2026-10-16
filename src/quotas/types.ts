/** One aggregated usage group: provider/model within one project directory. */
export interface UsageRow {
  provider: string;
  model: string;
  directory: string;
  messages: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  quotaErrors: number;
  lastQuotaAt: number | null;
}

export interface UsageTotals {
  messages: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  quotaErrors: number;
  total: number;
}

export interface ModelUsage {
  provider: string;
  model: string;
  total: number;
  input: number;
  output: number;
  cacheRead: number;
  messages: number;
  quotaErrors: number;
}

export interface ProjectUsage {
  directory: string;
  total: number;
  messages: number;
  quotaErrors: number;
}

/** Latest provider quota error seen for one provider/model in the window. */
export interface QuotaHit {
  provider: string;
  model: string;
  count: number;
  lastAt: number;
  lastMessage: string;
}

export interface UsageReport {
  since: number;
  until: number;
  rows: UsageRow[];
  totals: UsageTotals;
  byModel: ModelUsage[];
  byProject: ProjectUsage[];
  quotaHits: QuotaHit[];
}

/** Raw CLIProxy management `auth-files` entry; only the fields the bot reads. */
export interface CliproxyAccount {
  id?: string;
  name?: string;
  provider?: string;
  label?: string;
  email?: string;
  status?: string;
  status_message?: string;
  disabled?: boolean;
  unavailable?: boolean;
  auth_index?: string;
  project_id?: string;
  success?: number;
  failed?: number;
  next_retry_after?: string;
}

export interface CliproxyUnavailableAccount {
  label: string;
  status: string;
  statusMessage: string;
  nextRetryAt: number | null;
}

export interface CliproxyProviderSummary {
  provider: string;
  total: number;
  active: number;
  unavailable: number;
  disabled: number;
  success: number;
  failed: number;
  unavailableAccounts: CliproxyUnavailableAccount[];
}

/** What the report shows for the CLIProxy section. */
export type CliproxySection =
  | { status: "disabled" }
  | { status: "rejected" }
  | { status: "error"; message: string }
  | { status: "ok"; providers: CliproxyProviderSummary[] };

/** One usage window (e.g. 5h, 7d) or model bucket of a provider account. */
export interface QuotaWindow {
  label: string;
  usedPercent: number | null;
  remainingPercent: number | null;
  /** Epoch milliseconds. */
  resetsAt: number | null;
  note?: string;
}

export type ProviderQuotaStatus = "ok" | "limited" | "error" | "no_account" | "all_disabled";

export interface AccountQuota {
  /** Masked label, e.g. `ab***@domain`. Never a full email or user id. */
  accountLabel: string;
  plan?: string;
  status: ProviderQuotaStatus;
  message?: string;
  windows: QuotaWindow[];
}

export interface ProviderQuota {
  provider: string;
  status: ProviderQuotaStatus;
  accounts: AccountQuota[];
  message?: string;
}

export interface ProviderQuotasSection {
  status: "ok" | "disabled" | "auth_rejected" | "unreachable";
  providers: ProviderQuota[];
  fetchedAt: number;
}
