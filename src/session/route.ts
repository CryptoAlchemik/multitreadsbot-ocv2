export interface SessionRoute {
  readonly serverId: string;
  readonly sessionId: string;
}

export function sessionRouteKey(route: SessionRoute): string {
  return JSON.stringify([route.serverId, route.sessionId]);
}

export function sessionMessageKey(route: SessionRoute, messageId: string): string {
  return JSON.stringify([route.serverId, route.sessionId, messageId]);
}

export function defaultSessionRoute(sessionId: string): SessionRoute {
  return { serverId: "default", sessionId };
}
