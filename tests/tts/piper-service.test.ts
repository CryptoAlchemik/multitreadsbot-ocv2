import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockTts = vi.hoisted(() => ({
  piperApiUrl: "http://127.0.0.1:5005",
  piperStartCmd: "",
  piperIdleSeconds: 300,
  piperKeepLoaded: false,
}));

vi.mock("../../src/config.js", () => ({
  config: {
    tts: mockTts,
    telegram: { token: "test", allowedUserId: 0, proxyUrl: "" },
    opencode: {
      apiUrl: "http://localhost:4096",
      username: "opencode",
      password: "",
      model: { provider: "test", modelId: "test" },
    },
    server: { logLevel: "error" },
    bot: { locale: "en" },
    files: { maxFileSizeKb: 100 },
  },
}));

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: spawnMock,
}));

vi.mock("../../src/runtime/paths.js", () => ({
  getRuntimePaths: () => ({
    settingsFilePath: "/tmp/opencode/piper-test/settings.json",
    logsDirPath: "/tmp/opencode/piper-test/logs",
  }),
}));

import { ensurePiperService, isPiperAutostartEnabled } from "../../src/tts/piper-service.js";

function fakeChild() {
  return { on: vi.fn(), unref: vi.fn() };
}

describe("tts/piper-service", () => {
  beforeEach(() => {
    mockTts.piperApiUrl = "http://127.0.0.1:5005";
    mockTts.piperStartCmd = "";
    spawnMock.mockReset();
    spawnMock.mockReturnValue(fakeChild());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is disabled without a start command", () => {
    expect(isPiperAutostartEnabled()).toBe(false);
  });

  it("is disabled for non-local service URLs", () => {
    mockTts.piperStartCmd = "piper-server";
    mockTts.piperApiUrl = "http://tts.example.com:5005";
    expect(isPiperAutostartEnabled()).toBe(false);
  });

  it("does nothing when autostart is not configured", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await ensurePiperService();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("does not start the service when it already answers", async () => {
    mockTts.piperStartCmd = "piper-server";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));

    await ensurePiperService();

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("starts the service detached with the idle-exit environment and waits for health", async () => {
    mockTts.piperStartCmd = "piper-server --flag";
    mockTts.piperApiUrl = "http://127.0.0.1:5055";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("refused"))
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValue(new Response("{}", { status: 200 }));

    await ensurePiperService();

    expect(spawnMock).toHaveBeenCalledTimes(1);
    const [shell, args, options] = spawnMock.mock.calls[0];
    expect(shell).toBe("/bin/sh");
    expect(args).toEqual(["-c", "piper-server --flag"]);
    expect(options.detached).toBe(true);
    expect(options.env).toMatchObject({
      PIPER_HOST: "127.0.0.1",
      PIPER_PORT: "5055",
      PIPER_EXIT_ON_IDLE: "true",
      PIPER_IDLE_SECONDS: "300",
      PIPER_KEEP_LOADED_WHEN_TTS_ENABLED: "false",
      PIPER_SETTINGS_FILE: "/tmp/opencode/piper-test/settings.json",
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("starts the service once for concurrent requests", async () => {
    mockTts.piperStartCmd = "piper-server";
    let healthy = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (!healthy) {
        healthy = true;
        throw new Error("refused");
      }
      return new Response("{}", { status: 200 });
    });

    await Promise.all([ensurePiperService(), ensurePiperService(), ensurePiperService()]);

    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});
