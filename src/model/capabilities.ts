import { opencodeClient } from "../opencode/client.js";
import { logger } from "../utils/logger.js";
import { findModel, type OpenCodeModelCapabilities } from "../opencode/models.js";
import type { OpenCodeClient } from "../server/client-scope.js";

interface ModelCapabilitiesCache {
  [key: string]: OpenCodeModelCapabilities | null;
}

const capabilitiesCache: ModelCapabilitiesCache = {};

/**
 * Get model capabilities from OpenCode API
 * Results are cached in memory per model
 */
export async function getModelCapabilities(
  providerID: string,
  modelID: string,
  client: OpenCodeClient = opencodeClient,
): Promise<OpenCodeModelCapabilities | null> {
  const cacheKey = `${providerID}/${modelID}`;

  if (client === opencodeClient && capabilitiesCache[cacheKey] !== undefined) {
    logger.debug(`[ModelCapabilities] Cache hit for ${cacheKey}`);
    return capabilitiesCache[cacheKey];
  }

  try {
    logger.debug(`[ModelCapabilities] Fetching capabilities for ${cacheKey}`);
    const model = await findModel(client, providerID, modelID);

    if (!model) {
      logger.warn(`[ModelCapabilities] Model ${cacheKey} not found`);
      if (client === opencodeClient) {
        capabilitiesCache[cacheKey] = null;
      }
      return null;
    }

    logger.debug(`[ModelCapabilities] Found capabilities for ${cacheKey}`);
    if (client === opencodeClient) {
      capabilitiesCache[cacheKey] = model.capabilities;
    }
    return model.capabilities;
  } catch (error) {
    logger.error("[ModelCapabilities] Failed to fetch providers:", error);
    if (client === opencodeClient) {
      capabilitiesCache[cacheKey] = null;
    }
    return null;
  }
}

/**
 * Check if model supports a specific input type
 */
export function supportsInput(
  capabilities: OpenCodeModelCapabilities | null,
  inputType: "image" | "pdf" | "audio" | "video",
): boolean {
  if (!capabilities) {
    return false;
  }

  return capabilities.input.includes(inputType);
}

/**
 * Check if model supports attachments in general
 */
export function supportsAttachment(capabilities: OpenCodeModelCapabilities | null): boolean {
  if (!capabilities) {
    return false;
  }

  return capabilities.input.some((input) => input !== "text");
}
