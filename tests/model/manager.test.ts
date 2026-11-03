import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  configMock,
  modelListMock,
  getClientForScopeMock,
  getClientForServerMock,
  getOpenChamberFavoriteModelsMock,
  messageListMock,
  sessionGetMock,
  settingsGetCurrentModelMock,
  settingsSetCurrentModelMock,
  readCachedFavoriteModelsMock,
  writeCachedFavoriteModelsMock,
} = vi.hoisted(() => ({
  getOpenChamberFavoriteModelsMock: vi.fn(),
  readCachedFavoriteModelsMock: vi.fn(),
  writeCachedFavoriteModelsMock: vi.fn(),
  configMock: {
    opencode: {
      model: {
        provider: "opencode",
        modelId: "big-pickle",
      },
    },
    pdf: {
      fallbackModel: { providerID: "opencode", modelID: "muse-spark-1.3-contributor-free" },
    },
  },
  modelListMock: vi.fn(),
  getClientForScopeMock: vi.fn(),
  getClientForServerMock: vi.fn(),
  messageListMock: vi.fn(),
  sessionGetMock: vi.fn(),
  settingsGetCurrentModelMock: vi.fn(),
  settingsSetCurrentModelMock: vi.fn(),
}));

vi.mock("../../src/config.js", () => ({
  config: configMock,
}));

vi.mock("../../src/opencode/client.js", () => ({
  opencodeClient: {
    model: { list: modelListMock },
  },
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForScope: getClientForScopeMock,
  getClientForServer: getClientForServerMock,
}));

vi.mock("../../src/goal/openchamber-client.js", () => ({
  getOpenChamberFavoriteModels: getOpenChamberFavoriteModelsMock,
}));

vi.mock("../../src/model/favorites-cache.js", () => ({
  readCachedFavoriteModels: readCachedFavoriteModelsMock,
  writeCachedFavoriteModels: writeCachedFavoriteModelsMock,
}));

vi.mock("../../src/settings/manager.js", () => ({
  getCurrentModel: settingsGetCurrentModelMock,
  getScopedModels: vi.fn(() => ({})),
  setCurrentModel: settingsSetCurrentModelMock,
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function makeModelList(models: Array<[providerID: string, modelID: string]>) {
  return {
    location: { directory: "/repo" },
    data: models.map(([providerID, modelID]) => ({
      id: `${providerID}/${modelID}`,
      providerID,
      modelID,
      name: modelID,
      enabled: true,
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      variants: [],
      limit: { context: 1000, output: 1000 },
    })),
  };
}

function assistantMessage(providerID: string, modelID: string) {
  return { type: "assistant", model: { id: modelID, providerID } };
}

import {
  __resetModelCatalogCacheForTests,
  getFavoriteModels,
  getModelSelectionLists,
  syncModelFromSession,
} from "../../src/model/manager.js";
import { logger } from "../../src/utils/logger.js";

describe("model/manager", () => {
  let tempDir = "";
  let originalXdgStateHome: string | undefined;
  let originalHome: string | undefined;

  beforeEach(() => {
    originalXdgStateHome = process.env.XDG_STATE_HOME;
    originalHome = process.env.HOME;
    modelListMock.mockReset();
    modelListMock.mockResolvedValue(
      makeModelList([
        ["openai", "gpt-4o"],
        ["openai", "gpt-3.5"],
        ["anthropic", "claude-sonnet"],
        ["google", "gemini-pro"],
        ["opencode", "big-pickle"],
      ]),
    );
    getClientForScopeMock.mockReset();
    getClientForScopeMock.mockResolvedValue({
      serverId: "default",
      client: { model: { list: modelListMock } },
    });
    getClientForServerMock.mockReset();
    getClientForServerMock.mockResolvedValue({
      serverId: "default",
      client: { message: { list: messageListMock }, session: { get: sessionGetMock } },
    });
    messageListMock.mockReset();
    messageListMock.mockResolvedValue({ data: [] });
    sessionGetMock.mockReset();
    sessionGetMock.mockResolvedValue({
      id: "session-1",
      title: "",
      location: { directory: "/repo" },
    });
    settingsGetCurrentModelMock.mockReset();
    settingsGetCurrentModelMock.mockReturnValue(undefined);
    settingsSetCurrentModelMock.mockReset();
    __resetModelCatalogCacheForTests();
  });

  afterEach(async () => {
    process.env.XDG_STATE_HOME = originalXdgStateHome;
    process.env.HOME = originalHome;

    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = "";
    }

    __resetModelCatalogCacheForTests();
  });

  async function setupMockModelFile(content: object): Promise<string> {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "opencode-model-test-"));
    const opencodeDir = path.join(tempDir, "opencode");
    await mkdir(opencodeDir, { recursive: true });
    const modelFilePath = path.join(opencodeDir, "model.json");
    await writeFile(modelFilePath, JSON.stringify(content), "utf-8");
    process.env.XDG_STATE_HOME = tempDir;
    return modelFilePath;
  }

  describe("getModelSelectionLists with OpenChamber favorites", () => {
    const openChamberServer = {
      goal: { provider: "openchamber", openchamber: { url: "http://127.0.0.1:3011" } },
    };

    beforeEach(() => {
      getOpenChamberFavoriteModelsMock.mockReset();
      readCachedFavoriteModelsMock.mockReset();
      readCachedFavoriteModelsMock.mockResolvedValue([]);
      writeCachedFavoriteModelsMock.mockReset();
      getClientForScopeMock.mockResolvedValue({
        serverId: "default",
        server: openChamberServer,
        client: { model: { list: modelListMock } },
      });
      process.env.XDG_STATE_HOME = path.join(os.tmpdir(), "opencode-model-test-missing");
    });

    it("puts OpenChamber favorites first, drops unknown models and removes them from available", async () => {
      getOpenChamberFavoriteModelsMock.mockResolvedValue([
        { providerID: "google", modelID: "gemini-pro" },
        { providerID: "ghost", modelID: "missing" },
        { providerID: "openai", modelID: "gpt-4o" },
      ]);

      const result = await getModelSelectionLists("scope");

      expect(result.favorites.slice(0, 2)).toEqual([
        { providerID: "google", modelID: "gemini-pro" },
        { providerID: "openai", modelID: "gpt-4o" },
      ]);
      expect(result.favorites).not.toContainEqual({ providerID: "ghost", modelID: "missing" });
      expect(result.available).not.toContainEqual({ providerID: "google", modelID: "gemini-pro" });
      expect(result.available).toContainEqual({ providerID: "openai", modelID: "gpt-3.5" });
    });

    it("saves the favorites it read from OpenChamber to the cache", async () => {
      const favorites = [{ providerID: "openai", modelID: "gpt-4o" }];
      getOpenChamberFavoriteModelsMock.mockResolvedValue(favorites);

      await getModelSelectionLists("scope");

      expect(writeCachedFavoriteModelsMock).toHaveBeenCalledWith("default", favorites);
    });

    it("shows cached favorites first when OpenChamber is unreachable", async () => {
      getOpenChamberFavoriteModelsMock.mockRejectedValue(new Error("down"));
      readCachedFavoriteModelsMock.mockResolvedValue([
        { providerID: "google", modelID: "gemini-pro" },
        { providerID: "ghost", modelID: "missing" },
      ]);

      const result = await getModelSelectionLists("scope");

      expect(readCachedFavoriteModelsMock).toHaveBeenCalledWith("default");
      expect(result.favorites[0]).toEqual({ providerID: "google", modelID: "gemini-pro" });
      expect(result.favorites).not.toContainEqual({ providerID: "ghost", modelID: "missing" });
    });

    it("falls back to the regular lists when OpenChamber is unreachable and nothing is cached", async () => {
      getOpenChamberFavoriteModelsMock.mockRejectedValue(new Error("down"));

      const result = await getModelSelectionLists("scope");

      expect(result.favorites).toEqual([{ providerID: "opencode", modelID: "big-pickle" }]);
      expect(result.available.length).toBe(4);
    });
  });

  describe("getModelSelectionLists", () => {
    it("returns favorites and recent from model.json", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "anthropic", modelID: "claude-sonnet" },
        ],
        recent: [
          { providerID: "google", modelID: "gemini-pro" },
          { providerID: "openai", modelID: "gpt-3.5" },
        ],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(3); // 2 from file + 1 default
      expect(result.favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.favorites).toContainEqual({
        providerID: "anthropic",
        modelID: "claude-sonnet",
      });
      expect(result.favorites).toContainEqual({ providerID: "opencode", modelID: "big-pickle" });

      expect(result.recent).toHaveLength(2);
      expect(result.recent).toContainEqual({ providerID: "google", modelID: "gemini-pro" });
      expect(result.recent).toContainEqual({ providerID: "openai", modelID: "gpt-3.5" });
    });

    it("deduplicates models with same provider/model combination", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "openai", modelID: "gpt-4o" }, // duplicate
          { providerID: "anthropic", modelID: "claude-sonnet" },
        ],
        recent: [],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(3); // 2 unique from file + 1 default
      const openaiGpt4oCount = result.favorites.filter(
        (m) => m.providerID === "openai" && m.modelID === "gpt-4o",
      ).length;
      expect(openaiGpt4oCount).toBe(1);
    });

    it("does not include recent models that are already in favorites", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "anthropic", modelID: "claude-sonnet" },
        ],
        recent: [
          { providerID: "openai", modelID: "gpt-4o" }, // duplicate of favorite
          { providerID: "google", modelID: "gemini-pro" }, // unique
        ],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.recent).not.toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.recent).toContainEqual({ providerID: "google", modelID: "gemini-pro" });
    });

    it("falls back to config model when model.json does not exist", async () => {
      // Set XDG_STATE_HOME to a non-existent directory
      tempDir = await mkdtemp(path.join(os.tmpdir(), "opencode-model-test-"));
      process.env.XDG_STATE_HOME = path.join(tempDir, "nonexistent");

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(1);
      expect(result.favorites[0]).toEqual({ providerID: "opencode", modelID: "big-pickle" });
      expect(result.recent).toHaveLength(0);
    });

    it("logs missing model.json at debug level without warning", async () => {
      tempDir = await mkdtemp(path.join(os.tmpdir(), "opencode-model-test-"));
      process.env.XDG_STATE_HOME = path.join(tempDir, "nonexistent");
      vi.mocked(logger.warn).mockClear();
      vi.mocked(logger.debug).mockClear();

      await getModelSelectionLists();

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining(path.join(tempDir, "nonexistent", "opencode", "model.json")),
      );
    });

    it("returns empty lists when file does not exist and no config model", async () => {
      tempDir = await mkdtemp(path.join(os.tmpdir(), "opencode-model-test-"));
      process.env.XDG_STATE_HOME = path.join(tempDir, "nonexistent");
      configMock.opencode.model.provider = "";
      configMock.opencode.model.modelId = "";

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(0);
      expect(result.recent).toHaveLength(0);

      // Restore config
      configMock.opencode.model.provider = "opencode";
      configMock.opencode.model.modelId = "big-pickle";
    });

    it("handles missing recent array gracefully", async () => {
      await setupMockModelFile({
        favorite: [{ providerID: "openai", modelID: "gpt-4o" }],
        // no recent field
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(2); // 1 from file + 1 default
      expect(result.recent).toHaveLength(0);
    });

    it("handles missing favorite array gracefully", async () => {
      await setupMockModelFile({
        // no favorite field
        recent: [{ providerID: "openai", modelID: "gpt-4o" }],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(1); // just default
      expect(result.recent).toHaveLength(1);
      expect(result.recent[0]).toEqual({ providerID: "openai", modelID: "gpt-4o" });
    });

    it("filters out invalid model entries with missing providerID", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "", modelID: "invalid-model" },
          { modelID: "no-provider" }, // missing providerID
        ],
        recent: [],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(2); // 1 valid from file + 1 default
      expect(result.favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.favorites).toContainEqual({ providerID: "opencode", modelID: "big-pickle" });
    });

    it("filters out invalid model entries with missing modelID", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "anthropic", modelID: "" },
          { providerID: "no-model" }, // missing modelID
        ],
        recent: [],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(2); // 1 valid from file + 1 default
      expect(result.favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
    });

    it("deduplicates default config model when already in favorites", async () => {
      // configMock has opencode/big-pickle as default
      await setupMockModelFile({
        favorite: [
          { providerID: "opencode", modelID: "big-pickle" }, // same as default
          { providerID: "openai", modelID: "gpt-4o" },
        ],
        recent: [],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toHaveLength(2); // should not duplicate the default
      const opencodeBigPickleCount = result.favorites.filter(
        (m) => m.providerID === "opencode" && m.modelID === "big-pickle",
      ).length;
      expect(opencodeBigPickleCount).toBe(1);
    });

    it("deduplicates recent models", async () => {
      await setupMockModelFile({
        favorite: [],
        recent: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "openai", modelID: "gpt-4o" }, // duplicate
          { providerID: "google", modelID: "gemini-pro" },
        ],
      });

      const result = await getModelSelectionLists();

      expect(result.recent).toHaveLength(2);
      expect(result.recent).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.recent).toContainEqual({ providerID: "google", modelID: "gemini-pro" });
    });

    it("filters unavailable favorites and recents using provider catalog", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "openai", modelID: "gpt-4o" },
          { providerID: "missing", modelID: "gone" },
        ],
        recent: [
          { providerID: "google", modelID: "gemini-pro" },
          { providerID: "missing", modelID: "also-gone" },
        ],
      });

      const result = await getModelSelectionLists();

      expect(result.favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(result.favorites).not.toContainEqual({ providerID: "missing", modelID: "gone" });
      expect(result.recent).toContainEqual({ providerID: "google", modelID: "gemini-pro" });
      expect(result.recent).not.toContainEqual({ providerID: "missing", modelID: "also-gone" });
    });

    it("isolates catalog validation by originating server", async () => {
      await setupMockModelFile({
        favorite: [
          { providerID: "server-one", modelID: "only-one" },
          { providerID: "server-two", modelID: "only-two" },
        ],
        recent: [],
      });
      getClientForScopeMock.mockImplementation(async (scopeKey: string) => ({
        serverId: scopeKey === "scope-one" ? "server-one" : "server-two",
        client: {
          model: {
            list: vi
              .fn()
              .mockResolvedValue(
                makeModelList(
                  scopeKey === "scope-one"
                    ? [["server-one", "only-one"]]
                    : [["server-two", "only-two"]],
                ),
              ),
          },
        },
      }));

      const firstServer = await getModelSelectionLists("scope-one");
      const secondServer = await getModelSelectionLists("scope-two");

      expect(firstServer.favorites).toContainEqual({
        providerID: "server-one",
        modelID: "only-one",
      });
      expect(firstServer.favorites).not.toContainEqual({
        providerID: "server-two",
        modelID: "only-two",
      });
      expect(secondServer.favorites).toContainEqual({
        providerID: "server-two",
        modelID: "only-two",
      });
      expect(secondServer.favorites).not.toContainEqual({
        providerID: "server-one",
        modelID: "only-one",
      });
    });
  });

  describe("getFavoriteModels", () => {
    it("returns only favorites from getModelSelectionLists", async () => {
      await setupMockModelFile({
        favorite: [{ providerID: "openai", modelID: "gpt-4o" }],
        recent: [{ providerID: "google", modelID: "gemini-pro" }],
      });

      const favorites = await getFavoriteModels();

      expect(favorites).toHaveLength(2); // 1 from file + 1 default
      expect(favorites).toContainEqual({ providerID: "openai", modelID: "gpt-4o" });
      expect(favorites).toContainEqual({ providerID: "opencode", modelID: "big-pickle" });
      // recent models should not be in favorites
      expect(favorites).not.toContainEqual({ providerID: "google", modelID: "gemini-pro" });
    });
  });

  describe("syncModelFromSession", () => {
    it("syncs the model from the session when there is no assistant message yet", async () => {
      sessionGetMock.mockResolvedValue({
        id: "session-1",
        title: "",
        model: { id: "gpt-4o", providerID: "openai" },
        location: { directory: "/repo" },
      });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(sessionGetMock).toHaveBeenCalledWith({ sessionID: "session-1" });
      expect(settingsSetCurrentModelMock).toHaveBeenCalledWith(
        { providerID: "openai", modelID: "gpt-4o", variant: "default" },
        "scope-x",
      );
      expect(result).toEqual({ providerID: "openai", modelID: "gpt-4o", variant: "default" });
    });

    it("syncs the model from the last assistant message of the session", async () => {
      messageListMock.mockResolvedValue({
        data: [assistantMessage("anthropic", "claude-sonnet")],
      });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(sessionGetMock).not.toHaveBeenCalled();
      expect(settingsSetCurrentModelMock).toHaveBeenCalledWith(
        { providerID: "anthropic", modelID: "claude-sonnet", variant: "default" },
        "scope-x",
      );
      expect(result).toEqual({
        providerID: "anthropic",
        modelID: "claude-sonnet",
        variant: "default",
      });
    });

    it("uses the server id of the session when resolving the client", async () => {
      messageListMock.mockResolvedValue({ data: [assistantMessage("openai", "gpt-4o")] });

      await syncModelFromSession("scope-x", { id: "session-1", serverId: "remote-server" });

      expect(getClientForServerMock).toHaveBeenCalledWith("remote-server");
      expect(messageListMock).toHaveBeenCalledWith({
        sessionID: "session-1",
        limit: 1,
        order: "desc",
        type: "assistant",
      });
    });

    it("falls back to the stored model when the session has no messages", async () => {
      messageListMock.mockResolvedValue({ data: [] });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(settingsSetCurrentModelMock).not.toHaveBeenCalled();
      expect(result).toEqual({ providerID: "opencode", modelID: "big-pickle", variant: "default" });
    });

    it("falls back to the stored model when the session model is unavailable in the catalog", async () => {
      messageListMock.mockResolvedValue({ data: [assistantMessage("missing", "gone")] });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(settingsSetCurrentModelMock).not.toHaveBeenCalled();
      expect(result).toEqual({ providerID: "opencode", modelID: "big-pickle", variant: "default" });
    });

    it("keeps the session model when the catalog is unavailable", async () => {
      getClientForScopeMock.mockResolvedValue({
        serverId: "default",
        client: { model: { list: vi.fn().mockRejectedValue(new Error("catalog down")) } },
      });
      messageListMock.mockResolvedValue({ data: [assistantMessage("openai", "gpt-4o")] });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(settingsSetCurrentModelMock).toHaveBeenCalledWith(
        { providerID: "openai", modelID: "gpt-4o", variant: "default" },
        "scope-x",
      );
      expect(result).toEqual({ providerID: "openai", modelID: "gpt-4o", variant: "default" });
    });

    it("keeps the stored model when the last assistant message used the PDF fallback model", async () => {
      settingsGetCurrentModelMock.mockReturnValue({ providerID: "openai", modelID: "gpt-4o" });
      modelListMock.mockResolvedValue(
        makeModelList([
          ["openai", "gpt-4o"],
          ["opencode", "muse-spark-1.3-contributor-free"],
        ]),
      );
      messageListMock.mockResolvedValue({
        data: [assistantMessage("opencode", "muse-spark-1.3-contributor-free")],
      });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(settingsSetCurrentModelMock).not.toHaveBeenCalled();
      expect(result).toEqual({ providerID: "openai", modelID: "gpt-4o", variant: "default" });
    });

    it("preserves the stored variant when syncing a new model", async () => {
      settingsGetCurrentModelMock.mockReturnValue({
        providerID: "openai",
        modelID: "gpt-4o",
        variant: "high",
      });
      messageListMock.mockResolvedValue({
        data: [assistantMessage("anthropic", "claude-sonnet")],
      });

      const result = await syncModelFromSession("scope-x", { id: "session-1" });

      expect(settingsSetCurrentModelMock).toHaveBeenCalledWith(
        { providerID: "anthropic", modelID: "claude-sonnet", variant: "high" },
        "scope-x",
      );
      expect(result).toEqual({
        providerID: "anthropic",
        modelID: "claude-sonnet",
        variant: "high",
      });
    });
  });
});
