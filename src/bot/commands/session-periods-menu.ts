import { InlineKeyboard } from "grammy";
import {
  filterSessionsByPeriod,
  parseSessionPeriod,
  SESSION_PERIODS,
  type SessionPeriod,
  type SessionPeriodCandidate,
} from "../../session/periods.js";
import { getDateLocale, t } from "../../i18n/index.js";
import { appendInlineMenuCancelButton } from "../handlers/inline-menu.js";
import type { OpenCodeClientV2 } from "../../opencode/client.js";

export const SESSION_PERIOD_CALLBACK_PREFIX = "session:period:";

export interface ServerSessionListItem {
  readonly id: string;
  readonly title: string;
  readonly directory: string;
  readonly time: {
    readonly created: number;
    readonly updated?: number;
    readonly archived?: number;
  };
}

export interface ServerSessionsPage {
  readonly sessions: readonly ServerSessionListItem[];
  readonly period: SessionPeriod;
  readonly page: number;
  readonly hasNext: boolean;
  readonly totalMatching: number;
}

export function buildPeriodCallback(period: SessionPeriod, page = 0): string {
  return `${SESSION_PERIOD_CALLBACK_PREFIX}${period}:${page}`;
}

export function parsePeriodCallback(data: string): { period: SessionPeriod; page: number } | null {
  if (!data.startsWith(SESSION_PERIOD_CALLBACK_PREFIX)) {
    return null;
  }
  const remainder = data.slice(SESSION_PERIOD_CALLBACK_PREFIX.length);
  const parts = remainder.split(":");
  const period = parseSessionPeriod(parts[0]);
  if (!period) {
    return null;
  }
  const rawPage = parts[1];
  const page = rawPage !== undefined ? Number(rawPage) : 0;
  if (!Number.isInteger(page) || page < 0) {
    return null;
  }
  return { period, page };
}

function getPeriodLabel(period: SessionPeriod, isActive: boolean): string {
  const baseName = period === "now" ? "Now" : period;
  return isActive ? `• ${baseName} •` : baseName;
}

export function appendPeriodButtons(
  keyboard: InlineKeyboard,
  activePeriod: SessionPeriod | null,
): InlineKeyboard {
  for (const period of SESSION_PERIODS) {
    keyboard.text(getPeriodLabel(period, period === activePeriod), buildPeriodCallback(period, 0));
  }
  return keyboard.row();
}

export function buildServerSessionsKeyboard(
  pageData: ServerSessionsPage,
  pageSize: number,
): InlineKeyboard {
  const keyboard = appendPeriodButtons(new InlineKeyboard(), pageData.period);

  // Session rows
  const localeForDate = getDateLocale();
  const pageStartIndex = pageData.page * pageSize;

  pageData.sessions.forEach((session, index) => {
    const timeMs = session.time.updated ?? session.time.created;
    const date = new Date(timeMs).toLocaleTimeString(localeForDate, {
      hour: "2-digit",
      minute: "2-digit",
    });
    // Extract base project folder name from directory path for concise display
    const dirParts = session.directory.split("/").filter(Boolean);
    const projectName = dirParts[dirParts.length - 1] ?? session.directory;
    const label = `${pageStartIndex + index + 1}. ${session.title} [${projectName}] (${date})`;
    keyboard.text(label, `session:${session.id}`).row();
  });

  // Pagination row
  if (pageData.page > 0) {
    keyboard.text(
      t("sessions.button.prev_page"),
      buildPeriodCallback(pageData.period, pageData.page - 1),
    );
  }
  if (pageData.hasNext) {
    keyboard.text(
      t("sessions.button.next_page"),
      buildPeriodCallback(pageData.period, pageData.page + 1),
    );
  }
  if (pageData.page > 0 || pageData.hasNext) {
    keyboard.row();
  }

  appendInlineMenuCancelButton(keyboard, "session");
  return keyboard;
}

export async function loadServerSessionsForPeriod(
  client: Pick<OpenCodeClientV2, "session">,
  period: SessionPeriod,
  page: number,
  pageSize: number,
  nowMs?: number,
): Promise<ServerSessionsPage> {
  const allSessions: SessionPeriodCandidate[] = [];
  let cursor: string | null | undefined;

  // Fetch all root sessions across all projects on this server
  do {
    const result = await client.session.list({
      parentID: null,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    allSessions.push(...result.data);
    cursor = result.cursor.next;
  } while (cursor);

  let activeSessionIds = new Set<string>();
  try {
    const activeObj = await client.session.active();
    activeSessionIds = new Set(Object.keys(activeObj));
  } catch {
    // If active call fails, proceed with empty set
  }

  const filtered = filterSessionsByPeriod(allSessions, period, {
    now: nowMs,
    activeSessionIds,
  });

  const startIndex = page * pageSize;
  const pageSessions = filtered.slice(startIndex, startIndex + pageSize).map((s) => ({
    id: s.id,
    title: s.title ?? t("session.untitled_title"),
    directory: s.location.directory,
    time: {
      created: s.time.created,
      ...(s.time.updated !== undefined ? { updated: s.time.updated } : {}),
      ...(s.time.archived !== undefined ? { archived: s.time.archived } : {}),
    },
  }));

  const hasNext = filtered.length > startIndex + pageSize;

  return {
    sessions: pageSessions,
    period,
    page,
    hasNext,
    totalMatching: filtered.length,
  };
}
