export type SttServiceErrorKind =
  | "unreachable"
  | "timeout"
  | "unauthorized"
  | "rateLimited"
  | "tooLarge"
  | "rejected"
  | "bodyParse"
  | "serverError"
  | "failed";

/**
 * Typed failure of the local Whisper-compatible STT service. `message` keeps the technical
 * detail for logs; user-facing text is chosen by `kind` (see service-user-message.ts).
 */
export class SttServiceError extends Error {
  constructor(
    readonly kind: SttServiceErrorKind,
    message: string,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SttServiceError";
  }
}

// FastAPI/Starlette answer 400 with this detail when they cannot read the multipart body,
// which in practice means the service could not spool the upload (for example a full /tmp).
const BODY_PARSE_DETAIL = "There was an error parsing the body";

export function kindForHttpStatus(status: number, body = ""): SttServiceErrorKind {
  if (status === 400 && body.includes(BODY_PARSE_DETAIL)) return "bodyParse";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rateLimited";
  if (status === 413) return "tooLarge";
  if (status === 408 || status === 504) return "timeout";
  if (status === 400 || status === 415 || status === 422) return "rejected";
  if (status >= 500) return "serverError";
  return "failed";
}

const TIMEOUT_CODES = new Set([
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "ETIMEDOUT",
]);

const UNREACHABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_SOCKET",
]);

function causeCode(error: Error): string | undefined {
  const cause: unknown = error.cause;
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    const code = (cause as { code: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * Wraps the `TypeError: fetch failed` that undici throws for network-level failures.
 * Returns undefined for any other error so the caller keeps rethrowing it unchanged.
 */
export function classifyFetchFailure(error: unknown): SttServiceError | undefined {
  if (!(error instanceof TypeError) || error.message !== "fetch failed") {
    return undefined;
  }
  const code = causeCode(error);
  const kind: SttServiceErrorKind =
    code && TIMEOUT_CODES.has(code)
      ? "timeout"
      : code && UNREACHABLE_CODES.has(code)
        ? "unreachable"
        : "failed";
  return new SttServiceError(kind, `STT request failed: fetch failed (${code ?? "no cause code"})`, undefined, {
    cause: error,
  });
}
