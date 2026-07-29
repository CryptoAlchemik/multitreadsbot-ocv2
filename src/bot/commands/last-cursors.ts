export type LastRole = "user" | "assistant";

export interface LastCursor {
  itemIndex: number;
  offset: number;
}

const lastCursors = new Map<string, LastCursor>();

function getCursorKey(scopeKey: string, sessionId: string, role: LastRole): string {
  return `${scopeKey}:${sessionId}:${role}`;
}

export function getLastCommandCursor(
  scopeKey: string,
  sessionId: string,
  role: LastRole,
): LastCursor | null {
  return lastCursors.get(getCursorKey(scopeKey, sessionId, role)) ?? null;
}

export function setLastCommandCursor(
  scopeKey: string,
  sessionId: string,
  role: LastRole,
  cursor: LastCursor,
): void {
  lastCursors.set(getCursorKey(scopeKey, sessionId, role), cursor);
}

export function resetLastCommandCursors(scopeKey?: string, sessionId?: string): void {
  if (!scopeKey || !sessionId) {
    lastCursors.clear();
    return;
  }

  for (const key of lastCursors.keys()) {
    if (key.startsWith(`${scopeKey}:${sessionId}:`)) {
      lastCursors.delete(key);
    }
  }
}
