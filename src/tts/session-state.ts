import { randomBytes } from "node:crypto";
import { sessionRouteKey, type SessionRoute } from "../session/route.js";

const MAX_PENDING_REPLIES = 200;

export interface PendingTtsReply {
  route: SessionRoute;
  chatId: number;
  threadId: number | null;
  text: string;
}

const alwaysSpokenSessions = new Set<string>();
const pendingReplies = new Map<string, PendingTtsReply>();

export function isSessionTtsEnabled(route: SessionRoute): boolean {
  return alwaysSpokenSessions.has(sessionRouteKey(route));
}

export function setSessionTtsEnabled(route: SessionRoute, enabled: boolean): void {
  const key = sessionRouteKey(route);
  if (enabled) {
    alwaysSpokenSessions.add(key);
  } else {
    alwaysSpokenSessions.delete(key);
  }
}

export function registerPendingTtsReply(reply: PendingTtsReply): string {
  const token = randomBytes(6).toString("base64url");
  pendingReplies.set(token, reply);

  if (pendingReplies.size > MAX_PENDING_REPLIES) {
    const oldestToken = pendingReplies.keys().next().value;
    if (oldestToken !== undefined) {
      pendingReplies.delete(oldestToken);
    }
  }

  return token;
}

export function getPendingTtsReply(token: string): PendingTtsReply | undefined {
  return pendingReplies.get(token);
}

export function resetTtsSessionState(): void {
  alwaysSpokenSessions.clear();
  pendingReplies.clear();
}
