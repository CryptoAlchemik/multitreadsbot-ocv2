import path from "node:path";
import { config } from "../config.js";
import { getClientForScope, getClientForServer } from "../server/client-scope.js";
import { getOpenChamberFavoriteModels } from "../goal/openchamber-client.js";
import { getCurrentModel, getScopedModels, setCurrentModel } from "../settings/manager.js";
import { listModels } from "../opencode/models.js";
import { readCachedFavoriteModels, writeCachedFavoriteModels } from "./favorites-cache.js";
import { logger } from "../utils/logger.js";
import type { FavoriteModel, ModelInfo, ModelSelectionLists } from "./types.js";

interface OpenCodeModelState {
  favorite?: Array<{ providerID?: string; modelID?: string }>;
  recent?: Array<{ providerID?: string; modelID?: string }>;
}

const MODEL_CATALOG_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_RESULTS_LIMIT = 10;

interface ModelCatalogCacheEntry {
  validModelKeys: Set<string> | null;
  allModels: FavoriteModel[] | null;
  expiresAt: number;
  fetchInFlight: Promise<Set<string> | null> | null;
}

const modelCatalogCacheByServerId = new Map<string, ModelCatalogCacheEntry>();

function getModelCatalogCacheEntry(serverId: string): ModelCatalogCacheEntry {
  const existing = modelCatalogCacheByServerId.get(serverId);
  if (existing) {
    return existing;
  }

  const entry: ModelCatalogCacheEntry = {
    validModelKeys: null,
    allModels: null,
    expiresAt: 0,
    fetchInFlight: null,
  };
  modelCatalogCacheByServerId.set(serverId, entry);
  return entry;
}

function getModelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`;
}

function getEnvDefaultModel(): FavoriteModel | null {
  const providerID = config.opencode.model.provider;
  const modelID = config.opencode.model.modelId;

  if (!providerID || !modelID) {
    return null;
  }

  return { providerID, modelID };
}

function dedupeModels(models: FavoriteModel[]): FavoriteModel[] {
  const unique = new Map<string, FavoriteModel>();

  for (const model of models) {
    const key = `${model.providerID}/${model.modelID}`;
    if (!unique.has(key)) {
      unique.set(key, model);
    }
  }

  return Array.from(unique.values());
}

function filterModelsByCatalog(
  models: FavoriteModel[],
  validModelKeys: Set<string> | null,
): FavoriteModel[] {
  if (!validModelKeys) {
    return models;
  }

  return models.filter((model) => validModelKeys.has(getModelKey(model.providerID, model.modelID)));
}

async function getValidModelKeys(scopeKey: string = "global"): Promise<Set<string> | null> {
  const { client, serverId } = await getClientForScope(scopeKey);
  const cacheEntry = getModelCatalogCacheEntry(serverId);
  if (cacheEntry.validModelKeys && Date.now() < cacheEntry.expiresAt) {
    logger.debug(
      `[ModelManager] Model catalog cache hit: serverId=${serverId}, models=${cacheEntry.validModelKeys.size}, ttlMs=${cacheEntry.expiresAt - Date.now()}`,
    );
    return cacheEntry.validModelKeys;
  }

  if (cacheEntry.fetchInFlight) {
    logger.debug("[ModelManager] Awaiting in-flight model catalog refresh");
    return cacheEntry.fetchInFlight;
  }

  cacheEntry.fetchInFlight = (async () => {
    try {
      logger.debug("[ModelManager] Refreshing model catalog from OpenCode API");
      const models = await listModels(client);

      const validModelKeys = new Set<string>();
      const allModels: FavoriteModel[] = [];
      const providerIDs = new Set<string>();

      for (const model of models) {
        if (!model.enabled) {
          continue;
        }
        providerIDs.add(model.providerID);
        validModelKeys.add(getModelKey(model.providerID, model.modelID));
        allModels.push({ providerID: model.providerID, modelID: model.modelID });
      }

      cacheEntry.validModelKeys = validModelKeys;
      cacheEntry.allModels = allModels;
      cacheEntry.expiresAt = Date.now() + MODEL_CATALOG_CACHE_TTL_MS;

      logger.debug(
        `[ModelManager] Model catalog refreshed: providers=${providerIDs.size}, models=${validModelKeys.size}`,
      );

      return cacheEntry.validModelKeys;
    } catch (err) {
      logger.warn("[ModelManager] Error refreshing model catalog:", err);

      if (cacheEntry.validModelKeys) {
        logger.warn("[ModelManager] Using stale model catalog cache after refresh exception");
        return cacheEntry.validModelKeys;
      }

      return null;
    } finally {
      cacheEntry.fetchInFlight = null;
    }
  })();

  return cacheEntry.fetchInFlight;
}

async function getCatalogModels(scopeKey: string): Promise<FavoriteModel[]> {
  try {
    const validModelKeys = await getValidModelKeys(scopeKey);
    const { serverId } = await getClientForScope(scopeKey);
    const allModels = getModelCatalogCacheEntry(serverId).allModels;
    if (!validModelKeys || !allModels) {
      logger.warn("[ModelManager] Failed to load provider catalog for model menu");
      return [];
    }
    return dedupeModels(allModels).sort((left, right) => {
      const leftKey = getModelKey(left.providerID, left.modelID);
      const rightKey = getModelKey(right.providerID, right.modelID);
      return leftKey.localeCompare(rightKey);
    });
  } catch (err) {
    logger.warn("[ModelManager] Error loading provider catalog for model menu:", err);
    return [];
  }
}

function normalizeFavoriteModels(state: OpenCodeModelState): FavoriteModel[] {
  if (!Array.isArray(state.favorite)) {
    return [];
  }

  return state.favorite
    .filter(
      (model): model is { providerID: string; modelID: string } =>
        typeof model?.providerID === "string" &&
        model.providerID.length > 0 &&
        typeof model.modelID === "string" &&
        model.modelID.length > 0,
    )
    .map((model) => ({
      providerID: model.providerID,
      modelID: model.modelID,
    }));
}

function normalizeRecentModels(state: OpenCodeModelState): FavoriteModel[] {
  if (!Array.isArray(state.recent)) {
    return [];
  }

  return state.recent
    .filter(
      (model): model is { providerID: string; modelID: string } =>
        typeof model?.providerID === "string" &&
        model.providerID.length > 0 &&
        typeof model.modelID === "string" &&
        model.modelID.length > 0,
    )
    .map((model) => ({
      providerID: model.providerID,
      modelID: model.modelID,
    }));
}

function getOpenCodeModelStatePath(): string {
  const xdgStateHome = process.env.XDG_STATE_HOME;

  if (xdgStateHome && xdgStateHome.trim().length > 0) {
    return path.join(xdgStateHome, "opencode", "model.json");
  }

  const homeDir = process.env.HOME || process.env.USERPROFILE || "";
  return path.join(homeDir, ".local", "state", "opencode", "model.json");
}

/**
 * Models starred in OpenChamber for the scope's server. Every successful read is saved to a
 * local cache that is used instead when OpenChamber is unreachable; empty when not configured.
 */
async function getOpenChamberFavorites(scopeKey: string): Promise<FavoriteModel[]> {
  try {
    const { server, serverId } = await getClientForScope(scopeKey);
    const openChamber =
      server?.goal?.provider === "openchamber" ? server.goal.openchamber : undefined;
    if (!openChamber) {
      return [];
    }

    let favorites: FavoriteModel[];
    try {
      favorites = await getOpenChamberFavoriteModels(openChamber);
      await writeCachedFavoriteModels(serverId, favorites);
    } catch (err) {
      logger.warn("[ModelManager] OpenChamber unavailable, using cached favorite models:", err);
      favorites = await readCachedFavoriteModels(serverId);
    }
    return filterModelsByCatalog(favorites, await getValidModelKeys(scopeKey));
  } catch (err) {
    logger.warn("[ModelManager] Failed to load OpenChamber favorite models:", err);
    return [];
  }
}

/**
 * Get favorite and recent models from OpenCode local state file.
 * OpenChamber favorites come first, config model is always treated as favorite.
 */
export async function getModelSelectionLists(
  scopeKey: string = "global",
): Promise<ModelSelectionLists> {
  const envDefaultModel = getEnvDefaultModel();
  const catalogModels = await getCatalogModels(scopeKey);
  const openChamberFavorites = await getOpenChamberFavorites(scopeKey);
  const stateFilePath = getOpenCodeModelStatePath();

  try {
    const fs = await import("fs/promises");

    const content = await fs.readFile(stateFilePath, "utf-8");
    const state = JSON.parse(content) as OpenCodeModelState;

    const rawFavorites = normalizeFavoriteModels(state);
    const rawRecent = normalizeRecentModels(state);
    const shouldValidateWithCatalog = rawFavorites.length > 0 || rawRecent.length > 0;
    const validModelKeys = shouldValidateWithCatalog ? await getValidModelKeys(scopeKey) : null;

    const validatedFavorites = filterModelsByCatalog(rawFavorites, validModelKeys);
    const validatedRecent = filterModelsByCatalog(rawRecent, validModelKeys);

    const favorites = dedupeModels([
      ...openChamberFavorites,
      ...validatedFavorites,
      ...(envDefaultModel ? [envDefaultModel] : []),
    ]);

    if (rawFavorites.length === 0 && envDefaultModel) {
      logger.info(
        `[ModelManager] No favorites in ${stateFilePath}, using config model as favorite`,
      );
    }

    if (favorites.length === 0) {
      logger.warn(`[ModelManager] No favorites in ${stateFilePath}`);
    }

    const filteredOutFavorites = rawFavorites.length - validatedFavorites.length;
    const filteredOutRecent = rawRecent.length - validatedRecent.length;

    if (filteredOutFavorites > 0 || filteredOutRecent > 0) {
      logger.info(
        `[ModelManager] Filtered unavailable models from OpenCode state: favoritesRemoved=${filteredOutFavorites}, recentRemoved=${filteredOutRecent}`,
      );
    }

    const favoriteKeys = new Set(
      favorites.map((model) => getModelKey(model.providerID, model.modelID)),
    );
    const recent = dedupeModels(validatedRecent).filter(
      (model) => !favoriteKeys.has(getModelKey(model.providerID, model.modelID)),
    );
    const usedKeys = new Set([
      ...favorites.map((model) => getModelKey(model.providerID, model.modelID)),
      ...recent.map((model) => getModelKey(model.providerID, model.modelID)),
    ]);
    const available = catalogModels.filter(
      (model) => !usedKeys.has(getModelKey(model.providerID, model.modelID)),
    );

    logger.debug(
      `[ModelManager] Loaded model selection lists from ${stateFilePath}: favorites=${favorites.length}, recent=${recent.length}, available=${available.length}`,
    );

    return { favorites, recent, available };
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") {
      logger.debug(`[ModelManager] OpenCode model state not found at ${stateFilePath}`);
    } else if (envDefaultModel) {
      logger.warn(
        "[ModelManager] Failed to load OpenCode model state, using config model as favorite:",
        err,
      );
    } else {
      logger.warn("[ModelManager] Failed to load OpenCode model state:", err);
    }

    const favorites = dedupeModels([
      ...openChamberFavorites,
      ...(envDefaultModel ? [envDefaultModel] : []),
    ]);
    const favoriteKeys = new Set(
      favorites.map((model) => getModelKey(model.providerID, model.modelID)),
    );
    return {
      favorites,
      recent: [],
      available: catalogModels.filter(
        (model) => !favoriteKeys.has(getModelKey(model.providerID, model.modelID)),
      ),
    };
  }
}

export async function reconcileStoredModelSelection(): Promise<void> {
  const scopedEntries = Object.entries(getScopedModels()).filter(([, model]) =>
    Boolean(model?.providerID && model.modelID),
  );

  if (scopedEntries.length === 0) {
    return;
  }

  const envDefaultModel = getEnvDefaultModel();
  if (!envDefaultModel) {
    logger.warn(
      "[ModelManager] Cannot reconcile unavailable stored models: env default model is missing",
    );
    return;
  }

  const fallbackModel: ModelInfo = {
    providerID: envDefaultModel.providerID,
    modelID: envDefaultModel.modelID,
    variant: "default",
  };

  for (const [scopeKey, model] of scopedEntries) {
    const validModelKeys = await getValidModelKeys(scopeKey);
    if (!validModelKeys) {
      logger.warn(
        `[ModelManager] Skipping stored model validation: catalog unavailable for ${scopeKey}`,
      );
      continue;
    }
    const currentModelKey = getModelKey(model.providerID, model.modelID);

    if (validModelKeys.has(currentModelKey)) {
      continue;
    }

    logger.warn(
      `[ModelManager] Stored model ${currentModelKey} is unavailable in scope ${scopeKey}, falling back to ${fallbackModel.providerID}/${fallbackModel.modelID}`,
    );
    setCurrentModel({ ...fallbackModel }, scopeKey);
  }
}

export function __resetModelCatalogCacheForTests(): void {
  modelCatalogCacheByServerId.clear();
}

/**
 * Get list of favorite models from OpenCode local state file
 * Falls back to env default model if file is unavailable or empty
 */
export async function getFavoriteModels(): Promise<FavoriteModel[]> {
  const { favorites } = await getModelSelectionLists();
  return favorites;
}

/**
 * Search models across the full provider catalog.
 * Matches case-insensitive substring against "providerID/modelID".
 * Returns at most SEARCH_RESULTS_LIMIT results sorted alphabetically.
 * @param query Search query string
 * @returns Matching models, empty array if catalog unavailable or no matches
 */
export async function searchModels(
  query: string,
  scopeKey: string = "global",
): Promise<FavoriteModel[]> {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [];
  }

  // Ensure catalog is loaded (uses cache if fresh)
  const validKeys = await getValidModelKeys(scopeKey);
  const { serverId } = await getClientForScope(scopeKey);
  const allModels = getModelCatalogCacheEntry(serverId).allModels;

  if (!validKeys || !allModels) {
    logger.warn("[ModelManager] Model catalog unavailable, skipping search");
    return [];
  }

  const results = allModels
    .filter((model) => {
      const key = getModelKey(model.providerID, model.modelID).toLowerCase();
      return key.includes(normalizedQuery);
    })
    .sort((a, b) => {
      const keyA = getModelKey(a.providerID, a.modelID).toLowerCase();
      const keyB = getModelKey(b.providerID, b.modelID).toLowerCase();
      return keyA.localeCompare(keyB);
    })
    .slice(0, SEARCH_RESULTS_LIMIT);

  logger.debug(`[ModelManager] Model search: query="${query}", results=${results.length}`);

  return results;
}

/**
 * Get current model from settings or fallback to config
 * @returns Current model info
 */
export function fetchCurrentModel(scopeKey: string = "global"): ModelInfo {
  return getStoredModel(scopeKey);
}

/**
 * Select model and persist to settings
 * @param modelInfo Model to select
 */
export function selectModel(modelInfo: ModelInfo, scopeKey: string = "global"): void {
  logger.info(`[ModelManager] Selected model: ${modelInfo.providerID}/${modelInfo.modelID}`);
  setCurrentModel(modelInfo, scopeKey);
}

/**
 * Get stored model from settings (synchronous)
 * ALWAYS returns a model - fallback to config if not found
 * @returns Current model info
 */
export function getStoredModel(scopeKey: string = "global"): ModelInfo {
  const storedModel = getCurrentModel(scopeKey);

  if (storedModel) {
    // Ensure variant is set (default to "default")
    if (!storedModel.variant) {
      storedModel.variant = "default";
    }
    return storedModel;
  }

  // Fallback to model from config (environment variables)
  if (config.opencode.model.provider && config.opencode.model.modelId) {
    logger.debug("[ModelManager] Using model from config");
    return {
      providerID: config.opencode.model.provider,
      modelID: config.opencode.model.modelId,
      variant: "default",
    };
  }

  // This should not happen if config is properly set
  logger.warn("[ModelManager] No model found in settings or config, returning empty model");
  return {
    providerID: "",
    modelID: "",
    variant: "default",
  };
}

/**
 * Read the model actually used by a session and persist it for the target scope.
 * Mirrors the agent sync in src/agent/manager.ts: without this, opening an
 * existing session would adopt the scope default model instead of the one the
 * session was running with. Falls back to the stored model of the target (or
 * fallback) scope when the session model cannot be determined or is unavailable.
 * @returns The model persisted for the target scope
 */
export async function syncModelFromSession(
  targetScopeKey: string,
  session: { id: string; serverId?: string },
  _directory?: string,
  fallbackScopeKey?: string,
): Promise<ModelInfo> {
  const fallback = getStoredModel(fallbackScopeKey ?? targetScopeKey);

  try {
    const { client } = await getClientForServer(session.serverId ?? "default");
    const response = await client.message.list({
      sessionID: session.id,
      limit: 1,
      order: "desc",
      type: "assistant",
    });

    const lastMessage = response.data[0];
    const sessionModelRef =
      lastMessage?.type === "assistant"
        ? lastMessage.model
        : (await client.session.get({ sessionID: session.id })).model;
    const providerID = sessionModelRef?.providerID;
    const modelID = sessionModelRef?.id;

    if (!providerID || !modelID) {
      return fallback;
    }

    const validModelKeys = await getValidModelKeys(targetScopeKey);
    if (validModelKeys && !validModelKeys.has(getModelKey(providerID, modelID))) {
      logger.warn(
        `[ModelManager] Session model ${providerID}/${modelID} is unavailable in scope ${targetScopeKey}, keeping stored model`,
      );
      return fallback;
    }

    const storedModel = getStoredModel(targetScopeKey);
    const pdfFallbackModel = config.pdf.fallbackModel;
    const isPdfFallbackSessionModel =
      pdfFallbackModel?.providerID === providerID && pdfFallbackModel.modelID === modelID;
    if (
      isPdfFallbackSessionModel &&
      (storedModel.providerID !== providerID || storedModel.modelID !== modelID)
    ) {
      logger.debug(
        `[ModelManager] Session ${session.id} last model is PDF fallback ${providerID}/${modelID}, keeping stored model ${storedModel.providerID}/${storedModel.modelID}`,
      );
      return fallback;
    }

    const sessionModel: ModelInfo = {
      providerID,
      modelID,
      variant: storedModel.variant ?? "default",
    };

    logger.info(`[ModelManager] Synced model from session ${session.id}: ${providerID}/${modelID}`);
    setCurrentModel(sessionModel, targetScopeKey);
    return sessionModel;
  } catch (err) {
    logger.error("[ModelManager] Error syncing model from session:", err);
    return fallback;
  }
}
