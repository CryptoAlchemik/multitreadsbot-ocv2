import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

export interface McpTextContent {
  readonly type: "text";
  readonly text: string;
}

export interface McpToolResult {
  readonly isError?: boolean;
  readonly content?: readonly McpTextContent[];
  readonly structuredContent?: unknown;
  readonly largeMediaSupported?: boolean;
}

export type MediaDownloadAdapter = { readonly kind: "legacy" } | { readonly kind: "sync" };

export type McpCallTool = (
  request: {
      readonly name: "media_download_start" | "media_download_status" | "download_media";
      readonly arguments:
      | { readonly entity: string; readonly message_id: number; readonly confirmed_large_media?: boolean }
      | { readonly entity: string; readonly message_id: number }
      | { readonly chat_id: string | number; readonly message_id: number; readonly include_metadata: true }
      | { readonly job_id: string };
  },
  options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
) => Promise<McpToolResult>;

export const MAX_MCP_MEDIA_BYTES = 512 * 1024 * 1024;
export const MAX_CONFIRMED_MCP_MEDIA_BYTES = 1024 * 1024 * 1024;
const POLL_DELAY_MS = [250, 500, 1_000, 2_000, 4_000, 5_000] as const;
// Bounds only the MCP download start/status polling phase, not media consumption or STT.
const POLL_DEADLINE_MS = 10 * 60_000;
const MCP_CALL_TIMEOUT_MS = 30_000;
// L-49: assumed worst-case Telegram download speed (about half of the ~1.2 MB/s measured on 2026-12-22), used to
// size the timeout of the single blocking download_media call.
const MIN_DOWNLOAD_BYTES_PER_SECOND = 512 * 1024;

export type McpDownloadOptions = {
  readonly downloadRoot: string;
  /** Known media size; lets the blocking download call wait long enough for big files. */
  readonly expectedBytes?: number;
  readonly confirmedLargeMedia?: boolean;
  readonly maxMediaBytes?: number;
  readonly signal?: AbortSignal;
  readonly deadlineMs?: number;
  readonly sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  readonly afterSourceOpen?: (path: string) => Promise<void>;
  /** Receives the canonical server-side original once it is verified, so the caller can delete it after delivery. */
  readonly onOriginalPath?: (path: string) => void;
  readonly preservePrivateCopy?: () => boolean;
};

type StartResponse =
  | { readonly job_id: string; readonly state: "queued" | "downloading" | "complete" }
  | { readonly error_code: ServerErrorCode };
type StatusResponse =
  | { readonly state: "queued" | "downloading" }
  | { readonly state: "complete"; readonly path: string }
  | {
      readonly state: "failed";
      readonly error_code?: TerminalErrorCode;
      readonly safe_message?: string;
    }
  | { readonly error_code: StatusErrorCode };

const SERVER_ERROR_MESSAGES = {
  invalid_input: "The media request is invalid.",
  message_not_found: "The Telegram message was not found.",
  no_media: "The Telegram message has no downloadable media.",
  queue_full: "The media download queue is full; try again later.",
  media_too_large: "This media exceeds the server's 512 MiB download limit.",
  telegram_lookup_failed: "Couldn't look up this Telegram media; retry later.",
  telegram_lookup_timeout: "Telegram lookup timed out; retry later.",
  unsafe_download_root: "The configured download location is unsafe.",
  service_unavailable: "The media download service is temporarily unavailable; retry later.",
  invalid_job: "The media download job is invalid or expired.",
  unknown_or_expired_job: "The media download job expired or is unavailable.",
  download_failed: "The media download failed.",
  unsafe_partial: "The partial media download was unsafe and cannot be used.",
} as const;
type ServerErrorCode = keyof typeof SERVER_ERROR_MESSAGES;
type StartErrorCode = Extract<
  ServerErrorCode,
  | "invalid_input"
  | "message_not_found"
    | "no_media"
    | "queue_full"
    | "media_too_large"
    | "telegram_lookup_failed"
    | "telegram_lookup_timeout"
  | "unsafe_download_root"
  | "service_unavailable"
>;
type StatusErrorCode = Extract<
  ServerErrorCode,
  "invalid_job" | "unknown_or_expired_job" | "service_unavailable"
>;
type TerminalErrorCode = Extract<ServerErrorCode, "download_failed" | "unsafe_partial">;

function isStartErrorCode(code: string): code is StartErrorCode {
  return (
    code === "invalid_input" ||
    code === "message_not_found" ||
    code === "no_media" ||
    code === "queue_full" ||
    code === "media_too_large" ||
    code === "telegram_lookup_failed" ||
    code === "telegram_lookup_timeout" ||
    code === "unsafe_download_root" ||
    code === "service_unavailable"
  );
}

function isStatusErrorCode(code: string): code is StatusErrorCode {
  return (
    code === "invalid_job" || code === "unknown_or_expired_job" || code === "service_unavailable"
  );
}

function isTerminalErrorCode(code: string): code is TerminalErrorCode {
  return code === "download_failed" || code === "unsafe_partial";
}

export class McpMediaServerError extends Error {
  readonly name = "McpMediaServerError";
  constructor(readonly code: ServerErrorCode) {
    super(SERVER_ERROR_MESSAGES[code]);
  }
}

export class McpDownloadTimeoutError extends Error {
  readonly name = "McpDownloadTimeoutError";

  constructor() {
    super("MCP Telegram download timed out");
  }
}

function syncCallTimeoutMs(expectedBytes: number | undefined): number {
  if (expectedBytes === undefined || !Number.isFinite(expectedBytes) || expectedBytes <= 0) {
    return MCP_CALL_TIMEOUT_MS;
  }
  return MCP_CALL_TIMEOUT_MS + Math.ceil(expectedBytes / MIN_DOWNLOAD_BYTES_PER_SECOND) * 1_000;
}

function isGenericTimeoutResult(result: McpToolResult): boolean {
  if (!result.isError) return false;
  return result.content?.some((item) => item.type === "text" && item.text.includes("GEN-TIMEOUT")) === true;
}

function syncStructuredResult(structuredContent: unknown): string | undefined {
  if (typeof structuredContent !== "object" || structuredContent === null || Array.isArray(structuredContent)) return undefined;
  const value = (structuredContent as Record<string, unknown>).result;
  return typeof value === "string" ? value : undefined;
}

export class MediaTooLargeError extends Error {
  readonly name = "MediaTooLargeError";

  constructor(readonly maximumBytes: number) {
    super(maximumBytes <= MAX_MCP_MEDIA_BYTES
        ? "Downloaded media exceeds the 512 MiB safety limit"
      : maximumBytes === MAX_CONFIRMED_MCP_MEDIA_BYTES
        ? "Downloaded media exceeds the 1 GiB safety limit"
        : "Downloaded media exceeds the configured safety limit");
  }
}

export class ConfirmedLargeMediaUnsupportedError extends Error {
  readonly name = "ConfirmedLargeMediaUnsupportedError";
  readonly code = "confirmed_large_media_unsupported";

  constructor() {
    super("Confirmed large media requires the asynchronous MCP download adapter");
  }
}

function isServerErrorCode(code: string): code is ServerErrorCode {
  return Object.hasOwn(SERVER_ERROR_MESSAGES, code);
}

function throwServerError(code: string): never {
  if (isServerErrorCode(code)) throw new McpMediaServerError(code);
  throw new Error("The media download service returned an unexpected error.");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("MCP Telegram returned an invalid response");
  }
}

function textResult(result: McpToolResult, operation: string): string {
  if (result.isError) throw new Error(`${operation} failed`);
  const text = result.content?.find((item) => item.type === "text")?.text;
  if (!text) throw new Error(`${operation} returned no result`);
  return text;
}

function parseStart(value: unknown): StartResponse {
  if (typeof value !== "object" || value === null) {
    throw new Error("media_download_start returned an invalid response");
  }
  if ("error_code" in value && typeof value.error_code === "string") {
    if (isStartErrorCode(value.error_code)) return { error_code: value.error_code };
    throw new Error("media_download_start returned an invalid response");
  }
  if (!("job_id" in value) || !("state" in value)) {
    throw new Error("media_download_start returned an invalid response");
  }
  const jobId = value.job_id;
  const state = value.state;
  if (
    typeof jobId !== "string" ||
    !jobId ||
    (state !== "queued" && state !== "downloading" && state !== "complete")
  ) {
    throw new Error("media_download_start returned an invalid response");
  }
  return { job_id: jobId, state };
}

function parseStatus(value: unknown): StatusResponse {
  if (typeof value !== "object" || value === null) {
    throw new Error("media_download_status returned an invalid response");
  }
  if (
    "error_code" in value &&
    typeof value.error_code === "string" &&
    (!("state" in value) || typeof value.state !== "string")
  ) {
    if (isStatusErrorCode(value.error_code)) return { error_code: value.error_code };
    throw new Error("media_download_status returned an invalid response");
  }
  if (!("state" in value)) throw new Error("media_download_status returned an invalid response");
  const state: unknown = value.state;
  switch (state) {
    case "queued":
    case "downloading":
      return { state };
    case "complete": {
      if (!("path" in value) || typeof value.path !== "string") {
        throw new Error("Completed media has no valid path");
      }
      return { state, path: value.path };
    }
    case "failed":
      if (!("error_code" in value)) return { state };
      if (typeof value.error_code !== "string" || !isTerminalErrorCode(value.error_code)) {
        throw new Error("media_download_status returned an invalid response");
      }
      return {
        state,
        error_code: value.error_code,
        ...("safe_message" in value && typeof value.safe_message === "string"
          ? { safe_message: value.safe_message }
          : {}),
      };
    default:
      throw new Error("media_download_status returned an invalid state");
  }
}

async function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason;
  await new Promise<void>((resolveSleep, reject) => {
    if (!signal) {
      setTimeout(resolveSleep, milliseconds);
      return;
    }
    const finish = (): void => {
      signal.removeEventListener("abort", abort);
      resolveSleep();
    };
    const abort = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

function awaitCallTool<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  signal.throwIfAborted();
  return new Promise<T>((resolveCall, rejectCall) => {
    const abort = (): void => {
      signal.removeEventListener("abort", abort);
      rejectCall(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolveCall(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        rejectCall(error);
      },
    );
  });
}

async function trustedCompletePath(
  path: string,
  rootPath: string,
  maxBytes: number,
): Promise<{ readonly path: string; readonly handle: Awaited<ReturnType<typeof open>> }> {
  if (!path.startsWith(sep)) throw new Error("Completed media has an invalid path");
  const root = await realpath(rootPath);
  if (root !== resolve(rootPath)) throw new Error("The trusted download root is not canonical");
  const canonical = await realpath(resolve(path));
  const pathRelative = relative(root, canonical);
  if (pathRelative === "" || pathRelative === ".." || pathRelative.startsWith(`..${sep}`)) {
    throw new Error("Completed media path is outside the trusted download root");
  }
  const pathStat = await lstat(canonical);
  if (!pathStat.isFile()) throw new Error("Completed media path is outside the trusted download root");
  const handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = await handle.stat();
    const openedPath = await realpath(`/proc/self/fd/${handle.fd}`);
    const openedRelative = relative(root, openedPath);
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      openedRelative === "" ||
      openedRelative === ".." ||
      openedRelative.startsWith(`..${sep}`)
    ) {
      throw new Error("Completed media path is outside the trusted download root");
    }
    if (file.size > maxBytes) throw new MediaTooLargeError(maxBytes);
    return { path: canonical, handle };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function copyVerifiedMedia(
  path: string,
  rootPath: string,
  maxBytes: number,
  afterSourceOpen?: (path: string) => Promise<void>,
  expectedBytes?: number,
  onOriginalPath?: (path: string) => void,
): Promise<{ readonly path: string; readonly directory: string }> {
  const { handle, path: canonicalPath } = await trustedCompletePath(path, rootPath, maxBytes);
  const directory = await mkdtemp(join(tmpdir(), "bot-transcribe-"));
  const destination = join(directory, "media");
  try {
    if (expectedBytes !== undefined && (await handle.stat()).size !== expectedBytes) {
      throw new Error("download_media returned an invalid response");
    }
    await afterSourceOpen?.(path);
    onOriginalPath?.(canonicalPath);
    const output = await open(
      destination,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const buffer = Buffer.alloc(64 * 1024);
      let position = 0;
      while (position <= maxBytes) {
        const { bytesRead } = await handle.read(
          buffer,
          0,
          Math.min(buffer.length, maxBytes + 1 - position),
          position,
        );
        if (bytesRead === 0) break;
        position += bytesRead;
        if (position > maxBytes) throw new MediaTooLargeError(maxBytes);
        await output.write(buffer, 0, bytesRead);
      }
    } finally {
      await output.close();
    }
    return { path: destination, directory };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

/**
 * Deletes a server-side original after its transcript was delivered. Only a regular file strictly inside the
 * trusted download root is removed; symlinks, the root itself and anything outside are left alone.
 */
export async function removeDeliveredOriginal(path: string, rootPath: string): Promise<void> {
  try {
    const root = await realpath(rootPath);
    const canonical = join(await realpath(dirname(path)), basename(path));
    const pathRelative = relative(root, canonical);
    if (pathRelative === "" || pathRelative === ".." || pathRelative.startsWith(`..${sep}`)) return;
    if (!(await lstat(canonical)).isFile()) return;
    await rm(canonical, { force: true });
  } catch {
    // Best effort: the age-based tmpfiles rule removes whatever is left.
  }
}

export async function removePrivateTranscriptionCopy(path: string): Promise<void> {
  if (!path.includes(`${sep}bot-transcribe-`)) return;
  await rm(dirname(path), { recursive: true, force: true });
}

function errorCodeFromResult(result: McpToolResult): string | undefined {
  const text = result.content?.find((item) => item.type === "text")?.text;
  if (!text) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || !("error_code" in parsed)) return undefined;
  return typeof parsed.error_code === "string" ? parsed.error_code : undefined;
}

/** Starts an async server-owned download and passes its trusted completed artifact to STT. */
export async function downloadLargeMediaWithMcp<T>(
  callTool: McpCallTool,
  entity: string,
  messageId: number,
  consume: (path: string) => Promise<T>,
  options: McpDownloadOptions,
  adapter: MediaDownloadAdapter = { kind: "legacy" },
): Promise<T> {
  const deadline = Date.now() + (options.deadlineMs ?? POLL_DEADLINE_MS);
  const acceptedMaximumBytes = options.confirmedLargeMedia === true && options.maxMediaBytes !== undefined && options.maxMediaBytes > MAX_MCP_MEDIA_BYTES
    ? Math.min(options.maxMediaBytes, MAX_CONFIRMED_MCP_MEDIA_BYTES)
    : Math.min(options.maxMediaBytes ?? MAX_MCP_MEDIA_BYTES, MAX_MCP_MEDIA_BYTES);
  const callToolBounded = (request: Parameters<McpCallTool>[0], callTimeoutMs = MCP_CALL_TIMEOUT_MS): ReturnType<McpCallTool> => {
    options.signal?.throwIfAborted();
    const timeoutMs = Math.min(callTimeoutMs, deadline - Date.now());
    if (timeoutMs <= 0) throw new McpDownloadTimeoutError();
    return awaitCallTool(callTool(request, { signal: options.signal, timeoutMs }), options.signal);
  };
  if (adapter.kind === "sync") {
    if (options.confirmedLargeMedia === true) throw new ConfirmedLargeMediaUnsupportedError();
    let result: McpToolResult;
    try {
      result = await callToolBounded(
        { name: "download_media", arguments: { chat_id: entity, message_id: messageId, include_metadata: true } },
        syncCallTimeoutMs(options.expectedBytes),
      );
    } catch (error) {
      if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) throw new McpDownloadTimeoutError();
      throw error;
    }
    if (isGenericTimeoutResult(result)) throw new McpDownloadTimeoutError();
    if (result.isError) throw new Error("download_media failed");
    const text = result.content?.find((item) => item.type === "text")?.text;
    const structuredResult = syncStructuredResult(result.structuredContent);
    if (!text && structuredResult === undefined) throw new Error("download_media returned no result");
    let metadataSource: string;
    if (text) {
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        if (/^[{[\"\d-]/.test(text.trim())) throw new Error("MCP Telegram returned an invalid response");
        throw new McpMediaServerError("download_failed");
      }
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new Error("download_media returned an invalid response");
      }
      // Wrapped `{result: "<json>"}` text, or the plain metadata object that chigwell telegram-mcp returns.
      if ("result" in payload) {
        if (typeof payload.result !== "string") throw new Error("download_media returned an invalid response");
        metadataSource = payload.result;
      } else if ("path" in payload) {
        metadataSource = text;
      } else {
        throw new Error("download_media returned an invalid response");
      }
    } else {
      metadataSource = structuredResult as string;
    }
    const metadata = parseJson(metadataSource);
    if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata) || !("path" in metadata) || typeof metadata.path !== "string" || "error" in metadata || "error_code" in metadata) {
      throw new Error("download_media returned an invalid response");
    }
    if ("size_bytes" in metadata && (typeof metadata.size_bytes !== "number" || !Number.isSafeInteger(metadata.size_bytes) || metadata.size_bytes < 0)) throw new Error("download_media returned an invalid response");
    const privateCopy = await copyVerifiedMedia(
      metadata.path,
      options.downloadRoot,
      acceptedMaximumBytes,
      options.afterSourceOpen,
      "size_bytes" in metadata && typeof metadata.size_bytes === "number" ? metadata.size_bytes : undefined,
      options.onOriginalPath,
    );
    try {
      return await consume(privateCopy.path);
    } finally {
      if (!options.preservePrivateCopy?.()) {
        await rm(privateCopy.path, { force: true });
        await rm(privateCopy.directory, { recursive: true, force: true });
      }
    }
  }
  const startResult = await callToolBounded({
    name: "media_download_start",
    arguments: {
      entity,
      message_id: messageId,
      ...(options.confirmedLargeMedia === true ? { confirmed_large_media: true } : {}),
    },
  });
  const startCode = errorCodeFromResult(startResult);
  if (startCode && startResult.isError) {
    if (isStartErrorCode(startCode)) throwServerError(startCode);
    throw new Error("media_download_start returned an invalid response");
  }
  if (startResult.isError) throw new Error("media_download_start failed");
  const start = parseStart(parseJson(textResult(startResult, "media_download_start")));
  if ("error_code" in start) throwServerError(start.error_code);
  let completeStatus: Extract<StatusResponse, { readonly path: string }> | undefined;
  let attempts = 0;
  if (start.state === "complete") {
    const statusResult = await callToolBounded({
      name: "media_download_status",
      arguments: { job_id: start.job_id },
    });
    if (statusResult.isError) throw new Error("media_download_status failed");
    const status = parseStatus(parseJson(textResult(statusResult, "media_download_status")));
    if ("error_code" in status) {
      if (status.error_code !== undefined) throwServerError(status.error_code);
      throw new Error("media_download_status returned an invalid response");
    }
    if (status.state !== "complete") throw new Error("MCP Telegram download timed out");
    completeStatus = status;
  } else {
    let done = false;
    let knownPath: string | undefined;
    while (!done) {
      options.signal?.throwIfAborted();
      const delay = POLL_DELAY_MS[Math.min(attempts, POLL_DELAY_MS.length - 1)];
      if (delay === undefined || Date.now() + delay > deadline) throw new Error("MCP Telegram download timed out");
      await (options.sleep ?? sleep)(delay, options.signal);
      options.signal?.throwIfAborted();
      const nextResult = await callToolBounded({ name: "media_download_status", arguments: { job_id: start.job_id } });
      const nextCode = errorCodeFromResult(nextResult);
      if (nextCode && nextResult.isError) {
        if (isStatusErrorCode(nextCode) || isTerminalErrorCode(nextCode)) throwServerError(nextCode);
        throw new Error("media_download_status returned an invalid response");
      }
      if (nextResult.isError) throw new Error("media_download_status failed");
      const nextStatus = parseStatus(parseJson(textResult(nextResult, "media_download_status")));
      if ("path" in nextStatus) knownPath = nextStatus.path;
      if ("error_code" in nextStatus) {
        if (nextStatus.error_code !== undefined) throwServerError(nextStatus.error_code);
        throw new Error("media_download_status returned an invalid response");
      }
      if (nextStatus.state === "failed") {
        if (nextStatus.error_code !== undefined) throwServerError(nextStatus.error_code);
        throw new Error("The media download failed.");
      }
      if (nextStatus.state === "complete") {
        completeStatus = nextStatus;
        done = true;
      }
      attempts += 1;
      if (Date.now() >= deadline && !done) throw new Error("MCP Telegram download timed out");
    }
    if (!completeStatus && knownPath !== undefined) completeStatus = { state: "complete", path: knownPath };
  }
  if (!completeStatus) throw new Error("MCP Telegram download timed out");
  const privateCopy = await copyVerifiedMedia(
    completeStatus.path,
    options.downloadRoot,
    acceptedMaximumBytes,
    options.afterSourceOpen,
    undefined,
    options.onOriginalPath,
  );
  try {
    return await consume(privateCopy.path);
  } finally {
    if (!options.preservePrivateCopy?.()) {
      await rm(privateCopy.path, { force: true });
      await rm(privateCopy.directory, { recursive: true, force: true });
    }
  }
}
