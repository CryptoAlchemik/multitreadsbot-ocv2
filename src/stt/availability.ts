import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { createSttServiceClient, type SttServiceClient } from "./service-client.js";
import type { SttModelId } from "./model.js";

export type ModelAvailability =
  | { kind: "installed" }
  | { kind: "download_offer" }
  | { kind: "not_installed" }
  | { kind: "check_failed" };

export function defaultSttServiceClient(): SttServiceClient {
  return createSttServiceClient({ baseUrl: config.stt.apiUrl, apiKey: config.stt.apiKey });
}

/**
 * Apply and download only proceed on a positive backend answer. The download offer is shown only
 * when the backend reports the model as not installed and advertises the download capability.
 */
export async function checkModelAvailability(
  client: SttServiceClient,
  model: SttModelId,
): Promise<ModelAvailability> {
  const status = await client.status();
  if (!status.ok) {
    logger.warn(`[WhisperModel] Backend status unavailable: ${status.reason}`);
    return { kind: "check_failed" };
  }
  const state = status.value.models.find((entry) => entry.id === model);
  if (state?.installed === true) {
    return { kind: "installed" };
  }
  if (state?.installed === false && status.value.downloadSupported) {
    return { kind: "download_offer" };
  }
  return { kind: "not_installed" };
}
