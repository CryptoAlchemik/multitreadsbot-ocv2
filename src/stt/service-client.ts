import { logger } from "../utils/logger.js";
import { isSttModelId, type SttModelId, type SttSettings } from "./model.js";

const REQUEST_TIMEOUT_MS = 10_000;

export type SttServiceFailureReason =
  | "not_configured"
  | "unauthorized"
  | "network"
  | "http"
  | "invalid_response"
  | "download_unavailable"
  | "apply_unavailable";

export type SttServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: SttServiceFailureReason; status?: number };

export interface SttModelState {
  id: SttModelId;
  /** `null` when the backend does not report install state for the model. */
  installed: boolean | null;
  downloading: boolean;
  /** Last download error reported by the backend, `null` when there is none. */
  downloadError: string | null;
}

export interface SttServiceStatus {
  models: SttModelState[];
  downloadSupported: boolean;
  /** `null` when the backend does not report the prewarm capability. */
  prewarmSupported: boolean | null;
}

export interface SttServiceClient {
  status(): Promise<SttServiceResult<SttServiceStatus>>;
  download(model: SttModelId): Promise<SttServiceResult<void>>;
  /** Always unavailable until the whisper-stt service exposes an apply contract. */
  apply(settings: SttSettings): Promise<SttServiceResult<void>>;
}

export interface SttServiceClientOptions {
  baseUrl: string | undefined;
  apiKey: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseModelEntry(entry: unknown): SttModelState[] {
  if (!isRecord(entry) || !isSttModelId(entry.id)) {
    return [];
  }
  return [
    {
      id: entry.id,
      installed: typeof entry.installed === "boolean" ? entry.installed : null,
      downloading: entry.downloading === true,
      downloadError: typeof entry.download_error === "string" ? entry.download_error : null,
    },
  ];
}

function parseStatus(body: unknown): SttServiceStatus | null {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    return null;
  }
  const capabilities = isRecord(body.capabilities) ? body.capabilities : {};
  return {
    models: body.data.flatMap(parseModelEntry),
    downloadSupported: capabilities.download === true,
    prewarmSupported: typeof capabilities.prewarm === "boolean" ? capabilities.prewarm : null,
  };
}

async function send(
  options: SttServiceClientOptions,
  method: "GET" | "POST",
  path: string,
): Promise<SttServiceResult<Response>> {
  if (!options.baseUrl || !options.apiKey) {
    return { ok: false, reason: "not_configured" };
  }
  try {
    const response = await fetch(`${options.baseUrl.replace(/\/+$/, "")}${path}`, {
      method,
      headers: { Authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401) {
      await response.body?.cancel();
      return { ok: false, reason: "unauthorized" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, reason: "http", status: response.status };
    }
    return { ok: true, value: response };
  } catch (err) {
    logger.warn(`[STT] whisper-stt request failed: ${method} ${path}`, err);
    return { ok: false, reason: "network" };
  }
}

async function fetchStatus(
  options: SttServiceClientOptions,
): Promise<SttServiceResult<SttServiceStatus>> {
  const response = await send(options, "GET", "/models");
  if (!response.ok) {
    return response;
  }
  const status = parseStatus(await response.value.json().catch(() => null));
  return status ? { ok: true, value: status } : { ok: false, reason: "invalid_response" };
}

/**
 * HTTP client for the whisper-stt service. Paths are relative to the STT API base URL
 * (`STT_API_URL`, which already ends with `/v1`). See docs/STT_SERVICE_API.md.
 */
export function createSttServiceClient(options: SttServiceClientOptions): SttServiceClient {
  return {
    status: () => fetchStatus(options),

    async download(model) {
      const status = await fetchStatus(options);
      if (!status.ok) {
        return status;
      }
      if (!status.value.downloadSupported) {
        return { ok: false, reason: "download_unavailable" };
      }
      const response = await send(options, "POST", `/models/${model}/download`);
      if (!response.ok) {
        return response;
      }
      if (response.value.status === 202) {
        return { ok: true, value: undefined };
      }
      await response.value.body?.cancel();
      return { ok: false, reason: "invalid_response" };
    },

    apply: async () => ({ ok: false, reason: "apply_unavailable" }),
  };
}
