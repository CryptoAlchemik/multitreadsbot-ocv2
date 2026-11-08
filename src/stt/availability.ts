import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { createSttServiceClient, type SttServiceClient } from "./service-client.js";
import type { SttModelId } from "./model.js";

export type ModelState =
  | { kind: "installed" }
  | { kind: "downloading" }
  | { kind: "not_installed"; downloadSupported: boolean; downloadError: string | null }
  /** The backend does not report install state for the model. */
  | { kind: "unknown" }
  /** The backend does not list the model at all. */
  | { kind: "not_listed" }
  /** The status request failed: service unreachable, not configured or rejected. */
  | { kind: "unavailable" };

export interface ModelStatus {
  state: ModelState;
  /** True only when the backend reports the prewarm capability. */
  prewarmActive: boolean;
}

export function defaultSttServiceClient(): SttServiceClient {
  return createSttServiceClient({ baseUrl: config.stt.apiUrl, apiKey: config.stt.apiKey });
}

/** Download is offered only for a missing model when the backend advertises the capability. */
export function canOfferDownload(state: ModelState): boolean {
  return state.kind === "not_installed" && state.downloadSupported;
}

export async function readModelStatus(
  client: SttServiceClient,
  model: SttModelId,
): Promise<ModelStatus> {
  const status = await client.status();
  if (!status.ok) {
    logger.warn(`[WhisperModel] Backend status unavailable: ${status.reason}`);
    return { state: { kind: "unavailable" }, prewarmActive: false };
  }
  const prewarmActive = status.value.prewarmSupported === true;
  const entry = status.value.models.find((candidate) => candidate.id === model);
  if (!entry) {
    return { state: { kind: "not_listed" }, prewarmActive };
  }
  if (entry.installed === true) {
    return { state: { kind: "installed" }, prewarmActive };
  }
  if (entry.downloading) {
    return { state: { kind: "downloading" }, prewarmActive };
  }
  if (entry.installed === null) {
    return { state: { kind: "unknown" }, prewarmActive };
  }
  return {
    state: {
      kind: "not_installed",
      downloadSupported: status.value.downloadSupported,
      downloadError: entry.downloadError,
    },
    prewarmActive,
  };
}
