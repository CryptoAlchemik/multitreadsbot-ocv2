import type { ServerGoalOpenChamberConfig } from "../server/types.js";
import { logger } from "../utils/logger.js";

const REQUEST_TIMEOUT_MS = 10_000;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{4,128}$/;

export type OpenChamberGoalStatus = "active" | "paused" | "blocked" | "budgetLimited" | "complete";

export interface OpenChamberGoal {
  id: string;
  objective: string;
  objectiveFile: boolean;
  status: OpenChamberGoalStatus;
  tokenBudget: number | null;
  tokensUsed: number;
  turnsUsed: number;
  blockedStreak: number;
  note: string;
  statusReason: string;
  lastAccountedMessageID: string;
  createdAt: number;
  updatedAt: number;
}

export type OpenChamberGoalPatch = Partial<OpenChamberGoal> | null;

interface SessionMetadataResponse {
  metadata?: { openchamber?: { goal?: OpenChamberGoal | null } } | null;
}

const sessionCookies = new Map<string, string>();

function assertValidSessionId(sessionId: string): void {
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error(`Invalid session id for OpenChamber goal: ${sessionId}`);
  }
}

function readPassword(config: ServerGoalOpenChamberConfig): string {
  if (!config.passwordEnv) {
    return "";
  }

  const password = process.env[config.passwordEnv];
  if (!password) {
    throw new Error(`Environment variable ${config.passwordEnv} is not set`);
  }

  return password;
}

async function login(config: ServerGoalOpenChamberConfig): Promise<string> {
  const response = await fetch(`${config.url}/auth/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: readPassword(config) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`OpenChamber login failed with HTTP ${response.status}`);
  }

  const cookie = response.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(";")[0])
    .join("; ");
  if (!cookie) {
    throw new Error("OpenChamber login returned no session cookie");
  }

  sessionCookies.set(config.url, cookie);
  logger.debug(`[Goal] OpenChamber session established: ${config.url}`);
  return cookie;
}

async function getCookie(config: ServerGoalOpenChamberConfig): Promise<string> {
  return sessionCookies.get(config.url) ?? (await login(config));
}

async function sendRequest(
  config: ServerGoalOpenChamberConfig,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const cookie = await getCookie(config);
  return fetch(`${config.url}${path}`, {
    method,
    headers: {
      cookie,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/** Sends an authenticated request, logging in again once when the cached cookie has expired. */
async function request(
  config: ServerGoalOpenChamberConfig,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  let response = await sendRequest(config, method, path, body);
  if (response.status === 401) {
    sessionCookies.delete(config.url);
    await login(config);
    response = await sendRequest(config, method, path, body);
  }

  return response;
}

async function ensureOk(response: Response, operation: string): Promise<void> {
  if (!response.ok) {
    throw new Error(`OpenChamber ${operation} failed with HTTP ${response.status}`);
  }
}

/** Returns the models starred in OpenChamber (its `favoriteModels` setting), in the order they were added. */
export async function getOpenChamberFavoriteModels(
  config: ServerGoalOpenChamberConfig,
): Promise<Array<{ providerID: string; modelID: string }>> {
  const response = await request(config, "GET", "/api/config/settings");
  await ensureOk(response, "settings read");

  const data = (await response.json()) as { favoriteModels?: unknown };
  if (!Array.isArray(data.favoriteModels)) {
    return [];
  }

  return data.favoriteModels.flatMap((entry: unknown) => {
    const { providerID, modelID } = (entry ?? {}) as { providerID?: unknown; modelID?: unknown };
    return typeof providerID === "string" && providerID && typeof modelID === "string" && modelID
      ? [{ providerID, modelID }]
      : [];
  });
}

export async function putObjective(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
  content: string,
): Promise<void> {
  assertValidSessionId(sessionId);
  const response = await request(config, "PUT", `/api/goals/objective/${sessionId}`, { content });
  await ensureOk(response, "objective write");
}

/** Returns the objective file content, or null when no objective file exists. */
export async function getObjective(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
): Promise<string | null> {
  assertValidSessionId(sessionId);
  const response = await request(config, "GET", `/api/goals/objective/${sessionId}`);
  if (response.status === 404) {
    return null;
  }
  await ensureOk(response, "objective read");

  const data = (await response.json()) as { content?: unknown };
  return typeof data.content === "string" ? data.content : null;
}

export async function deleteObjective(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
): Promise<void> {
  assertValidSessionId(sessionId);
  const response = await request(config, "DELETE", `/api/goals/objective/${sessionId}`);
  if (response.status === 404) {
    return;
  }
  await ensureOk(response, "objective delete");
}

export async function getSessionGoal(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
  directory: string,
): Promise<OpenChamberGoal | null> {
  assertValidSessionId(sessionId);
  const query = `?directory=${encodeURIComponent(directory)}`;
  const response = await request(
    config,
    "GET",
    `/api/openchamber/sessions/${sessionId}/metadata${query}`,
  );
  await ensureOk(response, "metadata read");

  const data = (await response.json()) as SessionMetadataResponse;
  return data.metadata?.openchamber?.goal ?? null;
}

/** Merge-patches the goal record; a null patch removes it. Writing a goal arms OpenChamber's loop. */
export async function patchSessionGoal(
  config: ServerGoalOpenChamberConfig,
  sessionId: string,
  directory: string,
  goal: OpenChamberGoalPatch,
): Promise<void> {
  assertValidSessionId(sessionId);
  const response = await request(
    config,
    "POST",
    `/api/openchamber/sessions/${sessionId}/metadata`,
    {
      patch: { openchamber: { goal } },
      directory,
    },
  );
  await ensureOk(response, "metadata write");
}
