import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  readCachedFavoriteModels,
  writeCachedFavoriteModels,
} from "../../src/model/favorites-cache.js";

describe("model/favorites-cache", () => {
  let dir = "";
  let originalHome: string | undefined;

  beforeEach(async () => {
    originalHome = process.env.OPENCODE_TELEGRAM_HOME;
    dir = await mkdtemp(path.join(os.tmpdir(), "favorites-cache-"));
    process.env.OPENCODE_TELEGRAM_HOME = dir;
  });

  afterEach(async () => {
    if (originalHome === undefined) {
      delete process.env.OPENCODE_TELEGRAM_HOME;
    } else {
      process.env.OPENCODE_TELEGRAM_HOME = originalHome;
    }
    await rm(dir, { recursive: true, force: true });
  });

  it("returns an empty list when nothing is cached", async () => {
    expect(await readCachedFavoriteModels("local")).toEqual([]);
  });

  it("stores favorites per server and reads them back", async () => {
    await writeCachedFavoriteModels("local", [{ providerID: "a", modelID: "m1" }]);
    await writeCachedFavoriteModels("other", [{ providerID: "b", modelID: "m2" }]);

    expect(await readCachedFavoriteModels("local")).toEqual([{ providerID: "a", modelID: "m1" }]);
    expect(await readCachedFavoriteModels("other")).toEqual([{ providerID: "b", modelID: "m2" }]);
  });
});
