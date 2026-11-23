import { parsePeriodCallback } from "./session-periods-menu.js";

export const SESSION_CALLBACK_PREFIX = "session:";
export const SESSION_PAGE_CALLBACK_PREFIX = "session:page:";
export const SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX = "session:archived:";

export function isSessionListCallback(data: string): boolean {
  return parseSessionPageCallback(data) !== null || parsePeriodCallback(data) !== null;
}

export function buildSessionPageCallback(page: number, includeArchived: boolean): string {
  const prefix = includeArchived ? SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX : SESSION_PAGE_CALLBACK_PREFIX;
  return `${prefix}${page}`;
}

export function parseSessionPageCallback(data: string): { page: number; includeArchived: boolean } | null {
  const includeArchived = data.startsWith(SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX);
  const prefix = includeArchived ? SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX : SESSION_PAGE_CALLBACK_PREFIX;
  if (!data.startsWith(prefix)) return null;
  const page = Number(data.slice(prefix.length));
  return Number.isInteger(page) && page >= 0 ? { page, includeArchived } : null;
}

export function parseSessionIdCallback(data: string): string | null {
  if (!data.startsWith(SESSION_CALLBACK_PREFIX) ||
      data.startsWith(SESSION_PAGE_CALLBACK_PREFIX) ||
      data.startsWith(SESSION_ARCHIVED_PAGE_CALLBACK_PREFIX) ||
      data.startsWith("session:period:")) return null;
  const sessionId = data.slice(SESSION_CALLBACK_PREFIX.length);
  return sessionId.length > 0 ? sessionId : null;
}
