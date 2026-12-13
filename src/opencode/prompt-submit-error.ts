/** Connect-phase failures: the request never reached the server. */
export const CONNECT_ERROR_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "EAI_AGAIN",
]);

type PlainObject = Record<string, unknown>;

function asObject(value: unknown): PlainObject | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  return value as PlainObject;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function readStatusCode(error: unknown): number | null {
  const root = asObject(error);
  if (!root) {
    return null;
  }

  const direct = root.statusCode ?? root.status;
  if (typeof direct === "number") {
    return direct;
  }

  const data = asObject(root.data);
  if (data) {
    const fromData = data.statusCode ?? data.status;
    if (typeof fromData === "number") {
      return fromData;
    }
  }

  const response = asObject(root.response);
  if (response && typeof response.status === "number") {
    return response.status;
  }

  return null;
}

function collectErrorTexts(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  const root = asObject(error);
  if (!root) {
    return "";
  }

  const parts: string[] = [];
  const directMessage = readString(root.message);
  const directError = readString(root.error);
  if (directMessage) {
    parts.push(directMessage);
  }
  if (directError) {
    parts.push(directError);
  }

  const data = asObject(root.data);
  if (data) {
    const dataMessage = readString(data.message);
    const responseBody = readString(data.responseBody);
    if (dataMessage) {
      parts.push(dataMessage);
    }
    if (responseBody) {
      parts.push(responseBody);
    }
  }

  if (Array.isArray(root.errors)) {
    for (const item of root.errors) {
      const itemObject = asObject(item);
      if (!itemObject) {
        continue;
      }

      const itemMessage = readString(itemObject.message) ?? readString(itemObject.error);
      if (itemMessage) {
        parts.push(itemMessage);
      }
    }
  }

  if (parts.length > 0) {
    return parts.join(" ");
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function looksBusyText(text: string): boolean {
  return /(\bbusy\b|already running|currently running|still running|in progress|another run|another task|please wait)/i.test(
    text,
  );
}

function looksMissingSessionText(text: string): boolean {
  return /(session.*not found|not found.*session|unknown session)/i.test(text);
}

export type PromptSubmitErrorType = "busy" | "session_not_found" | "unavailable" | "other";

const UNAVAILABLE_STATUS_CODES = new Set([502, 503, 504]);
// Mid-request transport failures. Kept out of CONNECT_ERROR_CODES: the fallback fetch must not replay them.
const TRANSPORT_ERROR_CODES = new Set(["ECONNRESET", "EPIPE", "ECONNABORTED"]);
const MAX_CAUSE_DEPTH = 5;

function isUnavailableCode(code: unknown): boolean {
  return (
    typeof code === "string" &&
    (CONNECT_ERROR_CODES.has(code) || TRANSPORT_ERROR_CODES.has(code) || code.startsWith("UND_ERR_"))
  );
}

/** Network failure, 502/503/504, timeout or a server that is not running. 4xx and 429 never count. */
function isServerUnavailableError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth += 1) {
    const root = asObject(current);
    if (!root) {
      break;
    }
    const status = readStatusCode(root);
    if (status !== null && UNAVAILABLE_STATUS_CODES.has(status)) {
      return true;
    }
    if (isUnavailableCode(root.code) || root.reason === "Transport") {
      return true;
    }
    const message = typeof root.message === "string" ? root.message : "";
    if (/fetch failed|timed out after \d+ms|server is not running/i.test(message)) {
      return true;
    }
    current = root.cause;
  }
  return false;
}

export function classifyPromptSubmitError(error: unknown): PromptSubmitErrorType {
  if (isServerUnavailableError(error)) {
    return "unavailable";
  }

  const statusCode = readStatusCode(error);
  const text = collectErrorTexts(error);

  if (statusCode === 409 || looksBusyText(text)) {
    return "busy";
  }

  if (statusCode === 404 || looksMissingSessionText(text)) {
    return "session_not_found";
  }

  return "other";
}

/**
 * True when the server reports that a session's project directory no longer exists: either the
 * declared `LocationNotFoundError` body, or the bare 404 of a directory-scoped request
 * (`ClientError` with reason `UnexpectedStatus` and cause `{ status: 404 }`).
 */
export function isLocationGone(error: unknown): boolean {
  const root = asObject(error);
  if (!root) {
    return false;
  }

  if (root._tag === "LocationNotFoundError") {
    return true;
  }

  const cause = asObject(root.cause);
  return root.reason === "UnexpectedStatus" && cause?.status === 404;
}
