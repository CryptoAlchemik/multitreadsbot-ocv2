import fs from "node:fs/promises";
import path from "node:path";
import { getRuntimePaths } from "../runtime/paths.js";
import { logger } from "../utils/logger.js";
import type { FavoriteModel } from "./types.js";

type FavoritesCache = Record<string, FavoriteModel[]>;

function getCacheFilePath(): string {
  return path.join(getRuntimePaths().appHome, "favorite-models.json");
}

async function readCache(): Promise<FavoritesCache> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(getCacheFilePath(), "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as FavoritesCache)
      : {};
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      logger.warn("[ModelFavoritesCache] Failed to read favorites cache:", error);
    }
    return {};
  }
}

/** Last favorites successfully read from OpenChamber for the server; used when it is unreachable. */
export async function readCachedFavoriteModels(serverId: string): Promise<FavoriteModel[]> {
  const models = (await readCache())[serverId];
  return Array.isArray(models)
    ? models.filter((model) => Boolean(model?.providerID && model.modelID))
    : [];
}

export async function writeCachedFavoriteModels(
  serverId: string,
  models: FavoriteModel[],
): Promise<void> {
  try {
    const cache = await readCache();
    cache[serverId] = models.map(({ providerID, modelID }) => ({ providerID, modelID }));
    const filePath = getCacheFilePath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(cache, null, 2));
  } catch (error) {
    logger.warn("[ModelFavoritesCache] Failed to write favorites cache:", error);
  }
}
