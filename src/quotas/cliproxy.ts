import type {
  CliproxyAccount,
  CliproxyProviderSummary,
  CliproxySection,
  CliproxyUnavailableAccount,
} from "./types.js";
import { logger } from "../utils/logger.js";
import { redactErrorForLog } from "../utils/log-redact.js";

const REQUEST_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 60_000;
const STATUS_MESSAGE_MAX_LENGTH = 80;

export const CLIPROXY_AUTH_REJECTED = "CLIPROXY_AUTH_REJECTED";

/** Thrown on 401/403. Callers must not retry: CLIProxy bans IPs after failed management auth. */
export class CliproxyAuthError extends Error {
  constructor() {
    super(CLIPROXY_AUTH_REJECTED);
    this.name = "CliproxyAuthError";
  }
}

type FetchImpl = typeof fetch;

export interface CliproxyApiCallRequest {
  method: "GET" | "POST";
  url: string;
  header?: Record<string, string>;
  /** String request body, sent as-is by CLIProxy. */
  data?: string;
}

/** Provider response relayed by CLIProxy `POST /v0/management/api-call`. */
export interface CliproxyApiCallResponse {
  status_code: number;
  header?: Record<string, string[] | string>;
  /** Raw response body text (provider JSON, usually a string). */
  body: string;
}

const API_CALL_MAX_CONCURRENT = 2;

interface CacheEntry {
  fetchedAt: number;
  files?: CliproxyAccount[];
  authRejected: boolean;
}

/** Read-only client for CLIProxy `GET /v0/management/auth-files` with a 60s response cache. */
export class CliproxyManagementClient {
  private cache: CacheEntry | null = null;
  private apiCallsInFlight = 0;
  private readonly apiCallQueue: Array<() => void> = [];

  constructor(
    private readonly baseUrl: string,
    private readonly key: string,
    private readonly fetchImpl: FetchImpl = fetch,
  ) {}

  private managementUrl(path: string): string {
    return `${this.baseUrl.replace(/\/+$/, "")}/v0/management/${path}`;
  }

  /** Performs a provider HTTP request through CLIProxy using the account's `auth_index`. */
  async apiCall(
    authIndex: string,
    request: CliproxyApiCallRequest,
  ): Promise<CliproxyApiCallResponse> {
    await this.acquireApiCallSlot();
    try {
      return await this.postApiCall(authIndex, request);
    } finally {
      this.releaseApiCallSlot();
    }
  }

  private async postApiCall(
    authIndex: string,
    request: CliproxyApiCallRequest,
  ): Promise<CliproxyApiCallResponse> {
    const response = await this.fetchImpl(this.managementUrl("api-call"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ authIndex, ...request }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 401 || response.status === 403) {
      this.cache = { fetchedAt: Date.now(), authRejected: true };
      logger.warn(
        `[Quotas] CLIProxy management key rejected on api-call (HTTP ${response.status})`,
      );
      throw new CliproxyAuthError();
    }
    if (!response.ok) {
      throw new Error(`CLIProxy api-call returned HTTP ${response.status}`);
    }
    return (await response.json()) as CliproxyApiCallResponse;
  }

  private acquireApiCallSlot(): Promise<void> {
    if (this.apiCallsInFlight < API_CALL_MAX_CONCURRENT) {
      this.apiCallsInFlight += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.apiCallQueue.push(() => {
        this.apiCallsInFlight += 1;
        resolve();
      });
    });
  }

  private releaseApiCallSlot(): void {
    this.apiCallsInFlight -= 1;
    this.apiCallQueue.shift()?.();
  }

  async listAccounts(now: number = Date.now()): Promise<CliproxyAccount[]> {
    if (this.cache && now - this.cache.fetchedAt < CACHE_TTL_MS) {
      if (this.cache.authRejected) {
        throw new CliproxyAuthError();
      }
      return this.cache.files ?? [];
    }

    const url = `${this.baseUrl.replace(/\/+$/, "")}/v0/management/auth-files`;
    const response = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.key}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 401 || response.status === 403) {
      this.cache = { fetchedAt: now, authRejected: true };
      logger.warn(`[Quotas] CLIProxy management key rejected (HTTP ${response.status})`);
      throw new CliproxyAuthError();
    }
    if (!response.ok) {
      throw new Error(`CLIProxy management API returned HTTP ${response.status}`);
    }

    const body = (await response.json()) as { files?: CliproxyAccount[] };
    const files = Array.isArray(body.files) ? body.files : [];
    this.cache = { fetchedAt: now, files, authRejected: false };
    return files;
  }
}

function trimMessage(message: string | undefined): string {
  const text = (message ?? "").replace(/\s+/g, " ").trim();
  return text.length > STATUS_MESSAGE_MAX_LENGTH
    ? `${text.slice(0, STATUS_MESSAGE_MAX_LENGTH - 1)}…`
    : text;
}

function parseRetryAt(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function toUnavailable(account: CliproxyAccount): CliproxyUnavailableAccount {
  return {
    label: account.label ?? account.email ?? "-",
    status: account.status ?? "unknown",
    statusMessage: trimMessage(account.status_message),
    nextRetryAt: parseRetryAt(account.next_retry_after),
  };
}

/** Pure per-provider summary of raw auth-files entries. Ids and tokens are never copied. */
export function summarizeAccounts(files: CliproxyAccount[]): CliproxyProviderSummary[] {
  const groups = new Map<string, CliproxyProviderSummary>();
  for (const account of files) {
    const provider = account.provider ?? "unknown";
    const group = groups.get(provider) ?? {
      provider,
      total: 0,
      active: 0,
      unavailable: 0,
      disabled: 0,
      success: 0,
      failed: 0,
      unavailableAccounts: [],
    };
    group.total += 1;
    group.success += account.success ?? 0;
    group.failed += account.failed ?? 0;
    if (account.disabled || account.status === "disabled") {
      group.disabled += 1;
    } else if (account.unavailable || account.status === "error") {
      group.unavailable += 1;
      group.unavailableAccounts.push(toUnavailable(account));
    } else if (account.status === "active") {
      group.active += 1;
    }
    groups.set(provider, group);
  }
  return [...groups.values()].sort((a, b) => a.provider.localeCompare(b.provider));
}

/** Loads the CLIProxy section for the report; every failure becomes a section state, never a throw. */
export async function loadCliproxySection(
  client: CliproxyManagementClient | null,
): Promise<CliproxySection> {
  if (!client) {
    return { status: "disabled" };
  }
  try {
    const files = await client.listAccounts();
    return { status: "ok", providers: summarizeAccounts(files) };
  } catch (err) {
    if (err instanceof CliproxyAuthError) {
      return { status: "rejected" };
    }
    logger.warn("[Quotas] CLIProxy account state unavailable:", redactErrorForLog(err));
    return { status: "error", message: err instanceof Error ? err.message : String(err) };
  }
}
