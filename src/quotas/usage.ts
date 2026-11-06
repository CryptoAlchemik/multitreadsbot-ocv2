import path from "path";
import Database from "better-sqlite3";
import type {
  ModelUsage,
  ProjectUsage,
  QuotaHit,
  UsageReport,
  UsageRow,
  UsageTotals,
} from "./types.js";

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_PATTERN = /^(\d+)([mhd])$/;
const UNIT_MS: Record<string, number> = {
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/** Parses `30m`, `1h`, `24h`, `7d` into milliseconds. Empty input means the 24h default. */
export function parseWindow(arg?: string): number {
  const normalized = arg?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return DEFAULT_WINDOW_MS;
  }
  const match = WINDOW_PATTERN.exec(normalized);
  const amount = match ? Number.parseInt(match[1] ?? "", 10) : 0;
  const unit = match?.[2] ?? "";
  if (!match || amount <= 0) {
    throw new Error(`Invalid quota window: ${arg}`);
  }
  return amount * UNIT_MS[unit]!;
}

/** UTC timestamp for midnight at the start of the local calendar day. */
export function startOfToday(now: number, timezone?: string): number {
  const timeZone = timezone?.trim() || "UTC";
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }
  const localEpoch = (timestamp: number): number => {
    const parts = formatter.formatToParts(new Date(timestamp));
    const value = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(
      value("year"),
      value("month") - 1,
      value("day"),
      value("hour"),
      value("minute"),
      value("second"),
    );
  };
  const currentParts = formatter.formatToParts(new Date(now));
  const currentValue = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(currentParts.find((part) => part.type === type)?.value);
  const target = Date.UTC(
    currentValue("year"),
    currentValue("month") - 1,
    currentValue("day"),
  );
  let candidate = target;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const offset = localEpoch(candidate) - candidate;
    candidate = target - offset;
  }
  return candidate;
}

interface UsageQueryRow {
  provider: string | null;
  model: string | null;
  directory: string | null;
  messages: number;
  input: number;
  output: number;
  reasoning: number;
  cache_read: number;
  cache_write: number;
  quota_errors: number;
  last_quota_at: number | null;
}

interface QuotaQueryRow {
  provider: string | null;
  model: string | null;
  count: number;
  last_at: number;
  last_message: string | null;
}

const USAGE_QUERY = `
  SELECT json_extract(m.data,'$.model.providerID') AS provider,
         json_extract(m.data,'$.model.id') AS model,
         s.directory AS directory,
         COUNT(*) AS messages,
         SUM(COALESCE(json_extract(m.data,'$.tokens.input'),0)) AS input,
         SUM(COALESCE(json_extract(m.data,'$.tokens.output'),0)) AS output,
         SUM(COALESCE(json_extract(m.data,'$.tokens.reasoning'),0)) AS reasoning,
         SUM(COALESCE(json_extract(m.data,'$.tokens.cache.read'),0)) AS cache_read,
         SUM(COALESCE(json_extract(m.data,'$.tokens.cache.write'),0)) AS cache_write,
         SUM(CASE WHEN json_extract(m.data,'$.error.type')='provider.quota' THEN 1 ELSE 0 END) AS quota_errors,
         MAX(CASE WHEN json_extract(m.data,'$.error.type')='provider.quota' THEN m.time_created END) AS last_quota_at
  FROM session_message m JOIN session_v2 s ON s.id = m.session_id
  WHERE m.type='assistant' AND m.time_created > ?
  GROUP BY 1,2,3
`;

/**
 * Latest quota error per provider/model. The bare `error.message` column is taken from the
 * row holding MAX(time_created), which SQLite guarantees for min/max aggregates.
 */
const QUOTA_HITS_QUERY = `
  SELECT json_extract(m.data,'$.model.providerID') AS provider,
         json_extract(m.data,'$.model.id') AS model,
         COUNT(*) AS count,
         MAX(m.time_created) AS last_at,
         json_extract(m.data,'$.error.message') AS last_message
  FROM session_message m
  WHERE m.type='assistant'
    AND m.time_created > ?
    AND json_extract(m.data,'$.error.type')='provider.quota'
  GROUP BY 1,2
`;

function toUsageRow(row: UsageQueryRow): UsageRow {
  return {
    provider: row.provider ?? "unknown",
    model: row.model ?? "unknown",
    directory: row.directory ?? "unknown",
    messages: row.messages,
    input: row.input,
    output: row.output,
    reasoning: row.reasoning,
    cacheRead: row.cache_read,
    cacheWrite: row.cache_write,
    quotaErrors: row.quota_errors,
    lastQuotaAt: row.last_quota_at,
  };
}

/** Fresh tokens only: input + output + reasoning. Cache reads/writes are reported separately. */
export function rowTotal(row: Pick<UsageRow, "input" | "output" | "reasoning">): number {
  return row.input + row.output + row.reasoning;
}

function sumRows(rows: UsageRow[]): UsageTotals {
  const totals: UsageTotals = {
    messages: 0,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    quotaErrors: 0,
    total: 0,
  };
  for (const row of rows) {
    totals.messages += row.messages;
    totals.input += row.input;
    totals.output += row.output;
    totals.reasoning += row.reasoning;
    totals.cacheRead += row.cacheRead;
    totals.cacheWrite += row.cacheWrite;
    totals.quotaErrors += row.quotaErrors;
  }
  totals.total = rowTotal(totals);
  return totals;
}

function groupByModel(rows: UsageRow[]): ModelUsage[] {
  const groups = new Map<string, ModelUsage>();
  for (const row of rows) {
    const key = `${row.provider}/${row.model}`;
    const group = groups.get(key) ?? {
      provider: row.provider,
      model: row.model,
      total: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      messages: 0,
      quotaErrors: 0,
    };
    group.total += rowTotal(row);
    group.input += row.input;
    group.output += row.output;
    group.cacheRead += row.cacheRead;
    group.messages += row.messages;
    group.quotaErrors += row.quotaErrors;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

function groupByProject(rows: UsageRow[]): ProjectUsage[] {
  const groups = new Map<string, ProjectUsage>();
  for (const row of rows) {
    const group = groups.get(row.directory) ?? {
      directory: row.directory,
      total: 0,
      messages: 0,
      quotaErrors: 0,
    };
    group.total += rowTotal(row);
    group.messages += row.messages;
    group.quotaErrors += row.quotaErrors;
    groups.set(row.directory, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

/** Pure aggregation of grouped usage rows: sorted rows, totals, per-model and per-project sums. */
export function aggregateUsage(
  rows: UsageRow[],
): Pick<UsageReport, "rows" | "totals" | "byModel" | "byProject"> {
  const sorted = [...rows].sort((a, b) => rowTotal(b) - rowTotal(a));
  return {
    rows: sorted,
    totals: sumRows(sorted),
    byModel: groupByModel(sorted),
    byProject: groupByProject(sorted),
  };
}

/**
 * Reads token usage and quota hits from the OpenCode SQLite DB since `sinceMs`.
 * The DB is opened read-only and always closed. Missing DB throws.
 */
export function readUsage(dbPath: string, sinceMs: number, now: number = Date.now()): UsageReport {
  const db = new Database(path.resolve(dbPath), { readonly: true, fileMustExist: true });
  try {
    const usageRows = (db.prepare(USAGE_QUERY).all(sinceMs) as UsageQueryRow[]).map(toUsageRow);
    const quotaRows = db.prepare(QUOTA_HITS_QUERY).all(sinceMs) as QuotaQueryRow[];
    const quotaHits: QuotaHit[] = quotaRows
      .map((row) => ({
        provider: row.provider ?? "unknown",
        model: row.model ?? "unknown",
        count: row.count,
        lastAt: row.last_at,
        lastMessage: row.last_message ?? "",
      }))
      .sort((a, b) => b.lastAt - a.lastAt);
    return {
      since: sinceMs,
      until: now,
      ...aggregateUsage(usageRows),
      quotaHits,
    };
  } finally {
    db.close();
  }
}
