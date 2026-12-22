import { CliproxyAuthError } from "./cliproxy.js";
import type {
  CliproxyApiCallRequest,
  CliproxyApiCallResponse,
  CliproxyManagementClient,
} from "./cliproxy.js";
import type {
  AccountQuota,
  CliproxyAccount,
  ProviderQuota,
  ProviderQuotaStatus,
  ProviderQuotasSection,
  QuotaWindow,
} from "./types.js";
import { logger } from "../utils/logger.js";
import { redactErrorForLog } from "../utils/log-redact.js";

const ACCOUNT_CACHE_TTL_MS = 120_000;
const MESSAGE_MAX_LENGTH = 120;
const EXHAUSTED_REMAINING_PERCENT = 2;
const UNEXPECTED_SHAPE = "unexpected response shape";
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ANTHROPIC_BETA = "oauth-2025-04-20";
const CODEX_USER_AGENT = "codex_cli_rs/0.76.0 (Debian 13.0.0; x86_64) WindowsTerminal";
const ANTIGRAVITY_USER_AGENT = "antigravity/1.11.5 windows/amd64";
const ANTIGRAVITY_SUMMARY_URL =
  "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
const ANTIGRAVITY_SUMMARY_USER_AGENT = "antigravity/hub/2.23.0 darwin/arm64";

interface ParsedQuota {
  plan?: string;
  windows: QuotaWindow[];
  message?: string;
  limited?: boolean;
}

type QuotaParser = (
  body: unknown,
  now: number,
  rawPercents?: Map<string, number | null>,
) => ParsedQuota;

interface ProviderSpec {
  provider: string;
  matches: string[];
  request: (account: CliproxyAccount) => CliproxyApiCallRequest;
  parse: QuotaParser;
  /** Tried only when the primary request fails or returns an unexpected shape. */
  fallback?: {
    request: (account: CliproxyAccount) => CliproxyApiCallRequest;
    parse: QuotaParser;
  };
}

interface CachedAccountQuota {
  readonly fetchedAt: number;
  quota: AccountQuota;
}

export type ClaudeAdmissionSnapshot =
  | {
      readonly kind: "known";
      readonly fetchedAt: number;
      readonly remainingPercent: number;
      readonly windows: readonly string[];
      readonly resetAt: Readonly<Record<string, number>>;
    }
  | {
      readonly kind: "unknown";
      readonly reason: "missing_account" | "stale" | "invalid_quota";
    };

const CLAUDE_REQUIRED_WINDOWS = ["5h", "7d"] as const;
type ClaudeRequiredWindow = (typeof CLAUDE_REQUIRED_WINDOWS)[number];
const CLAUDE_WINDOW_KEYS: Readonly<Record<ClaudeRequiredWindow, string>> = {
  "5h": "five_hour",
  "7d": "seven_day",
};

class QuotaParseError extends Error {}

const accountCaches = new WeakMap<CliproxyManagementClient, Map<string, CachedAccountQuota>>();
const accountLoads = new WeakMap<CliproxyManagementClient, Map<string, Promise<CachedAccountQuota>>>();

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: "Bearer $TOKEN$", "Content-Type": "application/json", ...extra };
}

function projectBody(account: CliproxyAccount): string {
  return JSON.stringify(account.project_id ? { project: account.project_id } : {});
}

const PROVIDER_SPECS: ProviderSpec[] = [
  {
    provider: "antigravity",
    matches: ["antigravity"],
    request: (account) => ({
      method: "POST",
      url: ANTIGRAVITY_SUMMARY_URL,
      header: authHeaders({ "User-Agent": ANTIGRAVITY_SUMMARY_USER_AGENT }),
      data: projectBody(account),
    }),
    parse: parseAntigravitySummary,
    fallback: {
      request: (account) => ({
        method: "POST",
        url: "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
        header: authHeaders({ "User-Agent": ANTIGRAVITY_USER_AGENT }),
        data: projectBody(account),
      }),
      parse: parseAntigravity,
    },
  },
  {
    provider: "claude",
    matches: ["claude"],
    request: () => ({
      method: "GET",
      url: "https://api.anthropic.com/api/oauth/usage",
      header: authHeaders({ "anthropic-beta": ANTHROPIC_BETA }),
    }),
    parse: parseClaude,
  },
  {
    provider: "codex",
    matches: ["codex"],
    request: () => ({
      method: "GET",
      url: "https://chatgpt.com/backend-api/wham/usage",
      header: authHeaders({ "User-Agent": CODEX_USER_AGENT }),
    }),
    parse: parseCodex,
  },
  {
    provider: "gemini",
    matches: ["gemini", "gemini-cli"],
    request: (account) => ({
      method: "POST",
      url: "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota",
      header: authHeaders(),
      data: projectBody(account),
    }),
    parse: parseGemini,
  },
  {
    provider: "kimi",
    matches: ["kimi"],
    request: () => ({
      method: "GET",
      url: "https://api.kimi.com/coding/v1/usages",
      header: authHeaders(),
    }),
    parse: parseLenientUsage,
  },
  {
    provider: "xai",
    matches: ["xai"],
    request: () => ({
      method: "GET",
      url: "https://cli-chat-proxy.grok.com/v1/billing",
      header: authHeaders(),
    }),
    parse: parseLenientUsage,
  },
];

/** Provider keys rendered in `/quotas`, in display order. */
export const KNOWN_QUOTA_PROVIDERS: string[] = PROVIDER_SPECS.map((spec) => spec.provider);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  return value;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function toEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : time;
  }
  return null;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function percentWindow(label: string, used: unknown, resetAt: unknown): QuotaWindow {
  const usedValue = toNumber(used);
  const usedPercent = usedValue === null ? null : clampPercent(usedValue);
  return {
    label,
    usedPercent,
    remainingPercent: usedPercent === null ? null : 100 - usedPercent,
    resetsAt: toEpochMs(resetAt),
  };
}

const claudeRawPercentByWindow = new WeakMap<AccountQuota, ReadonlyMap<string, number | null>>();
const accountFetchTimes = new WeakMap<AccountQuota, number>();

function windowLabel(seconds: number | null, fallback: string): string {
  if (seconds === null || seconds <= 0) {
    return fallback;
  }
  if (seconds % 86_400 === 0) {
    return `${seconds / 86_400}d`;
  }
  if (seconds % 3_600 === 0) {
    return `${seconds / 3_600}h`;
  }
  return `${Math.round(seconds / 60)}m`;
}

function parseBody(raw: unknown): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new QuotaParseError("invalid JSON response");
  }
}

function parseClaude(
  body: unknown,
  _now: number,
  rawPercents?: Map<string, number | null>,
): ParsedQuota {
  const data = expectRecord(body);
  const windows: QuotaWindow[] = [];
  rawPercents?.clear();
  const add = (label: string, key: string): void => {
    const window = data[key];
    if (isRecord(window)) {
      windows.push(percentWindow(label, window.utilization, window.resets_at));
      rawPercents?.set(key, toNumber(window.utilization));
    }
  };
  add("5h", "five_hour");
  add("7d", "seven_day");
  add("7d opus", "seven_day_opus");
  add("7d sonnet", "seven_day_sonnet");
  if (windows.length === 0) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  if (
    ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"].some((key) => {
      const window = data[key];
      return window !== undefined && window !== null &&
        (!isRecord(window) || rawPercents?.get(key) === null || rawPercents?.get(key) === undefined);
    })
  ) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  return { windows };
}

function codexWindow(window: Record<string, unknown>, fallback: string, now: number): QuotaWindow {
  const resetAfter = toNumber(window.reset_after_seconds);
  const resetAt = window.reset_at ?? (resetAfter === null ? null : now + resetAfter * 1000);
  return percentWindow(
    windowLabel(toNumber(window.limit_window_seconds), fallback),
    window.used_percent,
    resetAt,
  );
}

function codexCreditsWindow(credits: Record<string, unknown>): QuotaWindow | null {
  if (credits.unlimited === true) {
    return {
      label: "credits",
      usedPercent: null,
      remainingPercent: null,
      resetsAt: null,
      note: "unlimited",
    };
  }
  if (credits.has_credits !== true && credits.balance === undefined) {
    return null;
  }
  const balance =
    credits.balance === undefined || credits.balance === null
      ? "available"
      : `balance ${String(credits.balance)}`;
  return {
    label: "credits",
    usedPercent: null,
    remainingPercent: null,
    resetsAt: null,
    note: balance,
  };
}

function parseCodex(body: unknown, now: number): ParsedQuota {
  const data = expectRecord(body);
  const rateLimit = expectRecord(data.rate_limit);
  const windows: QuotaWindow[] = [];
  const primary = rateLimit.primary_window;
  const secondary = rateLimit.secondary_window;
  if (isRecord(primary)) {
    windows.push(codexWindow(primary, "primary", now));
  }
  if (isRecord(secondary)) {
    windows.push(codexWindow(secondary, "secondary", now));
  }
  if (windows.length === 0) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  if (isRecord(data.credits)) {
    const credits = codexCreditsWindow(data.credits);
    if (credits) {
      windows.push(credits);
    }
  }
  const plan = typeof data.plan_type === "string" ? data.plan_type : undefined;
  const limited = rateLimit.limit_reached === true || rateLimit.allowed === false;
  return { plan, windows, limited };
}

function antigravityGroupName(displayName: string): string {
  const name = displayName.trim();
  if (/^gemini models?$/i.test(name)) {
    return "Gemini";
  }
  if (/claude and gpt/i.test(name)) {
    return "Claude / GPT";
  }
  return name.replace(/^gemini\s+\d+(\.\d+)?\s+/i, "") || name;
}

function antigravityBucketWindow(bucket: Record<string, unknown>): string {
  const raw = typeof bucket.window === "string" ? bucket.window.trim().toLowerCase() : "";
  if (raw === "weekly") {
    return "7d";
  }
  if (raw !== "") {
    return raw;
  }
  return typeof bucket.displayName === "string" ? bucket.displayName : "limit";
}

/** Group-level quotas (Gemini, Claude / GPT, Argon), each with a 5h and/or weekly bucket. */
function parseAntigravitySummary(body: unknown): ParsedQuota {
  const groups = expectRecord(body).groups;
  if (!Array.isArray(groups)) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  const windows: QuotaWindow[] = [];
  for (const group of groups) {
    if (!isRecord(group) || typeof group.displayName !== "string" || !Array.isArray(group.buckets)) {
      continue;
    }
    const name = antigravityGroupName(group.displayName);
    const buckets = group.buckets
      .filter(isRecord)
      .map((bucket) => ({ bucket, window: antigravityBucketWindow(bucket) }))
      .sort((a, b) => Number(b.window === "5h") - Number(a.window === "5h"));
    for (const { bucket, window } of buckets) {
      const remaining = toNumber(bucket.remainingFraction);
      if (remaining === null) {
        continue;
      }
      windows.push(percentWindow(`${name} ${window}`, (1 - remaining) * 100, bucket.resetTime));
    }
  }
  if (windows.length === 0) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  return { windows };
}

function parseAntigravity(body: unknown): ParsedQuota {
  const models = expectRecord(expectRecord(body).models);
  const windows: QuotaWindow[] = [];
  for (const [modelId, model] of Object.entries(models)) {
    if (!isRecord(model) || !isRecord(model.quotaInfo)) {
      continue;
    }
    const remaining = toNumber(model.quotaInfo.remainingFraction);
    if (remaining === null) {
      continue;
    }
    const label = typeof model.displayName === "string" ? model.displayName : modelId;
    windows.push(percentWindow(label, (1 - remaining) * 100, model.quotaInfo.resetTime));
  }
  windows.sort((a, b) => (a.remainingPercent ?? 0) - (b.remainingPercent ?? 0));
  return { windows };
}

function parseGemini(body: unknown): ParsedQuota {
  const buckets = expectRecord(body).buckets;
  if (!Array.isArray(buckets)) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  const windows: QuotaWindow[] = [];
  for (const bucket of buckets) {
    if (!isRecord(bucket)) {
      continue;
    }
    const modelId = typeof bucket.modelId === "string" ? bucket.modelId : "model";
    const label = typeof bucket.tokenType === "string" ? `${modelId} ${bucket.tokenType}` : modelId;
    const remaining = toNumber(bucket.remainingFraction);
    if (remaining !== null) {
      windows.push(percentWindow(label, (1 - remaining) * 100, bucket.resetTime));
      continue;
    }
    const amount = bucket.remainingAmount;
    if (typeof amount === "string" || typeof amount === "number") {
      windows.push({
        label,
        usedPercent: null,
        remainingPercent: null,
        resetsAt: toEpochMs(bucket.resetTime),
        note: `remaining ${String(amount)}`,
      });
    }
  }
  if (buckets.length > 0 && windows.length === 0) {
    throw new QuotaParseError(UNEXPECTED_SHAPE);
  }
  return { windows };
}

/** Kimi/xAI formats are unverified: accept any `used`/`limit`/`remaining` triple, otherwise report usage as unknown-format. */
function parseLenientUsage(body: unknown): ParsedQuota {
  const data = expectRecord(body);
  const candidates = [
    data,
    isRecord(data.usage) ? data.usage : null,
    ...(Array.isArray(data.limits) ? data.limits : []),
  ].filter(isRecord);
  const windows: QuotaWindow[] = [];
  for (const candidate of candidates) {
    const limit = toNumber(candidate.limit);
    const used = toNumber(candidate.used);
    const remaining = toNumber(candidate.remaining);
    if (limit === null || limit <= 0) {
      continue;
    }
    const usedValue = used ?? (remaining === null ? null : limit - remaining);
    if (usedValue === null) {
      continue;
    }
    const label = typeof candidate.name === "string" ? candidate.name : "usage";
    windows.push(
      percentWindow(label, (usedValue / limit) * 100, candidate.reset_at ?? candidate.resetTime),
    );
  }
  if (windows.length === 0) {
    return { windows, message: "usage available, format unknown" };
  }
  return { windows };
}

function maskIdentity(raw: string): string {
  const at = raw.lastIndexOf("@");
  if (at > 0) {
    return `${raw.slice(0, 2)}***${raw.slice(at)}`;
  }
  return `${raw.slice(0, 2)}***`;
}

function maskAccountLabel(account: CliproxyAccount): string {
  const raw = (account.email ?? account.label ?? "").trim();
  return raw === "" ? "account" : maskIdentity(raw);
}

/** Masks any email address embedded in free text (provider error messages, status messages). */
function maskText(text: string): string {
  return text.replace(EMAIL_PATTERN, (match) => maskIdentity(match));
}

function trimText(text: string | undefined): string | undefined {
  const cleaned = maskText((text ?? "").replace(/\s+/g, " ").trim());
  if (cleaned === "") {
    return undefined;
  }
  return cleaned.length > MESSAGE_MAX_LENGTH
    ? `${cleaned.slice(0, MESSAGE_MAX_LENGTH - 1)}…`
    : cleaned;
}

function isDisabled(account: CliproxyAccount): boolean {
  return account.disabled === true || account.status === "disabled";
}

function toAccountQuota(
  provider: string,
  parse: QuotaParser,
  label: string,
  response: CliproxyApiCallResponse,
  now: number,
): AccountQuota {
  if (response.status_code === 429) {
    return { accountLabel: label, status: "limited", message: "HTTP 429", windows: [] };
  }
  if (response.status_code < 200 || response.status_code >= 300) {
    return {
      accountLabel: label,
      status: "error",
      message: `HTTP ${response.status_code}`,
      windows: [],
    };
  }
  const rawPercents = new Map<string, number | null>();
  const parsed = parse(parseBody(response.body), now, provider === "claude" ? rawPercents : undefined);
  const limited =
    parsed.limited === true ||
    parsed.windows.some((window) => (window.usedPercent ?? 0) >= 100);
  const quota: AccountQuota = {
    accountLabel: label,
    ...(parsed.plan ? { plan: parsed.plan } : {}),
    status: limited ? "limited" : "ok",
    ...(parsed.message ? { message: parsed.message } : {}),
    windows: parsed.windows,
  };
  accountFetchTimes.set(quota, now);
  if (rawPercents.size > 0) claudeRawPercentByWindow.set(quota, rawPercents);
  return quota;
}

async function fetchAccountQuota(
  client: CliproxyManagementClient,
  spec: ProviderSpec,
  account: CliproxyAccount,
  authIndex: string,
  label: string,
  now: number,
): Promise<AccountQuota> {
  try {
    const response = await client.apiCall(authIndex, spec.request(account));
    if (!spec.fallback) {
      return toAccountQuota(spec.provider, spec.parse, label, response, now);
    }
    let primary: AccountQuota | null = null;
    try {
      primary = toAccountQuota(spec.provider, spec.parse, label, response, now);
    } catch (err) {
      if (!(err instanceof QuotaParseError)) {
        throw err;
      }
    }
    if (primary && primary.status !== "error") {
      return primary;
    }
    logger.debug(`[Quotas] ${spec.provider} primary endpoint unusable, trying fallback`);
    const fallbackResponse = await client.apiCall(authIndex, spec.fallback.request(account));
    return toAccountQuota(spec.provider, spec.fallback.parse, label, fallbackResponse, now);
  } catch (err) {
    if (err instanceof CliproxyAuthError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "request failed";
    logger.warn(`[Quotas] ${spec.provider} usage unavailable: ${message}`);
    return { accountLabel: label, status: "error", message: trimText(message), windows: [] };
  }
}

async function loadAccount(
  client: CliproxyManagementClient,
  spec: ProviderSpec,
  account: CliproxyAccount,
  now: number,
): Promise<AccountQuota> {
  return (await loadAccountSnapshot(client, spec, account, now)).quota;
}

async function loadAccountSnapshot(
  client: CliproxyManagementClient,
  spec: ProviderSpec,
  account: CliproxyAccount,
  now: number,
): Promise<CachedAccountQuota> {
  const label = maskAccountLabel(account);
  if (!account.auth_index) {
    return {
      fetchedAt: now,
      quota: {
        accountLabel: label,
        status: "error",
        message: "missing auth_index",
        windows: [],
      },
    };
  }
  const authIndex = account.auth_index;
  const cache = accountCaches.get(client) ?? new Map<string, CachedAccountQuota>();
  accountCaches.set(client, cache);
  const key = `${spec.provider}:${authIndex}`;
  const cached = cache.get(key);
  if (cached && now - cached.fetchedAt < ACCOUNT_CACHE_TTL_MS) {
    return cached;
  }
  if (cached) cache.delete(key);
  const inFlight = accountLoads.get(client) ?? new Map<string, Promise<CachedAccountQuota>>();
  accountLoads.set(client, inFlight);
  const loading = inFlight.get(key);
  if (loading) return loading;
  const request = fetchAccountQuota(client, spec, account, authIndex, label, now)
    .then((quota) => ({ fetchedAt: accountFetchTimes.get(quota) ?? now, quota }))
    .then((result) => {
      cache.set(key, result);
      return result;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

/** Conservative all-account Claude admission evidence, independent of display rounding. */
export async function loadClaudeAdmissionSnapshot(
  client: CliproxyManagementClient | null,
  now: number = Date.now(),
): Promise<ClaudeAdmissionSnapshot> {
  if (!client) return { kind: "unknown", reason: "missing_account" };
  try {
    const files = await client.listAccounts(now);
    const enabled = files.filter(
      (file) => (file.provider ?? "").toLowerCase() === "claude" && !isDisabled(file),
    );
  if (enabled.length === 0) return { kind: "unknown", reason: "missing_account" };
    const spec = PROVIDER_SPECS.find((entry) => entry.provider === "claude");
    if (!spec) return { kind: "unknown", reason: "invalid_quota" };
    const accounts = await Promise.all(
      enabled.map((account) => loadAccountSnapshot(client, spec, account, now)),
    );
    const rawRemaining: number[] = [];
    const resetAt: Record<string, number> = {};
    let fetchedAt = 0;
    for (const { quota, fetchedAt: accountFetchedAt } of accounts) {
      fetchedAt = Math.max(fetchedAt, accountFetchedAt);
      if (now - accountFetchedAt < 0 || now - accountFetchedAt >= ACCOUNT_CACHE_TTL_MS) {
        return { kind: "unknown", reason: "stale" };
      }
      if (quota.status !== "ok") {
        return { kind: "unknown", reason: "invalid_quota" };
      }
      for (const label of CLAUDE_REQUIRED_WINDOWS) {
        const window = quota.windows.find((entry) => entry.label === label);
        if (
          !window ||
          window.remainingPercent === null ||
          window.resetsAt === null ||
          window.resetsAt <= now
        ) {
          return { kind: "unknown", reason: "invalid_quota" };
        }
        const key = CLAUDE_WINDOW_KEYS[label];
        const used = claudeRawPercentByWindow.get(quota)?.get(key);
        if (
          used === undefined ||
          used === null ||
          used < 0 ||
          used > 100 ||
          window.usedPercent !== clampPercent(used)
        ) {
          return { kind: "unknown", reason: "invalid_quota" };
        }
        rawRemaining.push(100 - used);
        resetAt[label] = window.resetsAt;
      }
      for (const key of ["seven_day_opus", "seven_day_sonnet"]) {
        if (quota.windows.some((window) => window.label === (key === "seven_day_opus" ? "7d opus" : "7d sonnet"))) {
          const window = quota.windows.find((entry) => entry.label === (key === "seven_day_opus" ? "7d opus" : "7d sonnet"));
          const used = claudeRawPercentByWindow.get(quota)?.get(key);
          if (
            !window || window.resetsAt === null || window.resetsAt <= now ||
            used === undefined || used === null || used < 0 || used > 100 ||
            window.usedPercent !== clampPercent(used)
          ) {
            return { kind: "unknown", reason: "invalid_quota" };
          }
          rawRemaining.push(100 - used);
          resetAt[key] = window.resetsAt;
        }
      }
    }
    return {
      kind: "known",
      fetchedAt,
      remainingPercent: Math.min(...rawRemaining),
      windows: CLAUDE_REQUIRED_WINDOWS,
      resetAt,
    };
  } catch {
    return { kind: "unknown", reason: "invalid_quota" };
  }
}

function providerStatus(accounts: AccountQuota[]): ProviderQuotaStatus {
  if (accounts.length === 0) {
    return "no_account";
  }
  if (accounts.some((account) => account.status === "limited")) {
    return "limited";
  }
  if (accounts.every((account) => account.status === "error")) {
    return "error";
  }
  return "ok";
}

async function loadProvider(
  client: CliproxyManagementClient,
  spec: ProviderSpec,
  files: CliproxyAccount[],
  now: number,
): Promise<ProviderQuota> {
  const matching = files.filter((file) =>
    spec.matches.includes((file.provider ?? "").toLowerCase()),
  );
  const enabled = matching.filter((file) => !isDisabled(file));
  if (matching.length === 0) {
    return { provider: spec.provider, status: "no_account", accounts: [] };
  }
  if (enabled.length === 0) {
    const accounts = matching.map(
      (file): AccountQuota => ({
        accountLabel: maskAccountLabel(file),
        status: "all_disabled",
        ...(trimText(file.status_message) ? { message: trimText(file.status_message) } : {}),
        windows: [],
      }),
    );
    return { provider: spec.provider, status: "all_disabled", accounts };
  }
  const accounts = await Promise.all(enabled.map((file) => loadAccount(client, spec, file, now)));
  return { provider: spec.provider, status: providerStatus(accounts), accounts };
}

/** Fetches live quota for every known provider through CLIProxy. Never throws. */
export async function loadProviderQuotas(
  client: CliproxyManagementClient | null,
  now: number = Date.now(),
): Promise<ProviderQuotasSection> {
  if (!client) {
    return { status: "disabled", providers: [], fetchedAt: now };
  }
  try {
    const files = await client.listAccounts(now);
    const providers = await Promise.all(
      PROVIDER_SPECS.map((spec) => loadProvider(client, spec, files, now)),
    );
    return { status: "ok", providers, fetchedAt: now };
  } catch (err) {
    if (err instanceof CliproxyAuthError) {
      return { status: "auth_rejected", providers: [], fetchedAt: now };
    }
    logger.warn("[Quotas] provider quotas unavailable:", redactErrorForLog(err));
    return { status: "unreachable", providers: [], fetchedAt: now };
  }
}

/** Window with the least remaining capacity across ok/limited accounts, or null when none report percentages. */
export function pickWorstWindow(quota: ProviderQuota): QuotaWindow | null {
  let worst: QuotaWindow | null = null;
  for (const account of quota.accounts) {
    if (account.status !== "ok" && account.status !== "limited") {
      continue;
    }
    for (const window of account.windows) {
      if (window.remainingPercent === null) {
        continue;
      }
      if (worst === null || window.remainingPercent < (worst.remainingPercent ?? Infinity)) {
        worst = window;
      }
    }
  }
  return worst;
}

/** True when any account is rate-limited or has a window at or below 2% remaining. */
export function isProviderExhausted(quota: ProviderQuota): boolean {
  return quota.accounts.some(
    (account) =>
      account.status === "limited" ||
      (account.status === "ok" &&
        account.windows.some(
          (window) =>
            window.remainingPercent !== null &&
            window.remainingPercent <= EXHAUSTED_REMAINING_PERCENT,
        )),
  );
}
