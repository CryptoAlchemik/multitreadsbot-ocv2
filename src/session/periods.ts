export type SessionPeriod = "now" | "1h" | "3h" | "24h";

export const SESSION_PERIODS: readonly SessionPeriod[] = ["now", "1h", "3h", "24h"] as const;

export const NOW_WINDOW_MS = 5 * 60 * 1000;
export const ONE_HOUR_MS = 60 * 60 * 1000;
export const THREE_HOURS_MS = 3 * ONE_HOUR_MS;
export const TWENTY_FOUR_HOURS_MS = 24 * ONE_HOUR_MS;

export interface SessionPeriodCandidate {
  readonly id: string;
  readonly title?: string;
  readonly parentID?: string | null;
  readonly location: {
    readonly directory: string;
  };
  readonly time: {
    readonly created: number;
    readonly updated?: number;
    readonly archived?: number;
  };
  readonly metadata?: {
    readonly archived?: unknown;
    readonly [key: string]: unknown;
  };
}

export interface PeriodFilterOptions {
  readonly now?: number;
  readonly activeSessionIds?: ReadonlySet<string>;
}

export function parseSessionPeriod(raw: string | undefined): SessionPeriod | null {
  if (!raw) {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  switch (normalized) {
    case "now":
      return "now";
    case "1h":
      return "1h";
    case "3h":
      return "3h";
    case "24h":
      return "24h";
    default:
      return null;
  }
}

export function isSessionArchived(session: SessionPeriodCandidate): boolean {
  if (session.time.archived !== undefined) {
    return true;
  }
  const archived = session.metadata?.archived;
  return typeof archived === "number";
}

export function getSessionLastActivityTime(session: SessionPeriodCandidate): number {
  return session.time.updated ?? session.time.created;
}

export function filterSessionsByPeriod<T extends SessionPeriodCandidate>(
  sessions: readonly T[],
  period: SessionPeriod,
  options: PeriodFilterOptions = {},
): T[] {
  const now = options.now ?? Date.now();
  const activeIds = options.activeSessionIds ?? new Set<string>();

  const eligible = sessions.filter((session) => {
    if (isSessionArchived(session)) {
      return false;
    }
    if (session.parentID) {
      return false;
    }

    const lastActive = getSessionLastActivityTime(session);
    const age = now - lastActive;

    switch (period) {
      case "now":
        return activeIds.has(session.id) || age <= NOW_WINDOW_MS;
      case "1h":
        return age <= ONE_HOUR_MS;
      case "3h":
        return age <= THREE_HOURS_MS;
      case "24h":
        return age <= TWENTY_FOUR_HOURS_MS;
    }
  });

  return eligible.slice().sort((a, b) => getSessionLastActivityTime(b) - getSessionLastActivityTime(a));
}
