import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeLocale, setRuntimeLocale } from "../../../src/i18n/index.js";
import type { ModelStatus } from "../../../src/stt/availability.js";
import type {
  SttServiceClient,
  SttServiceResult,
  SttServiceStatus,
} from "../../../src/stt/service-client.js";
import {
  DOWNLOAD_POLL_INTERVAL_MS,
  DOWNLOAD_POLL_MAX_MS,
  __resetDownloadClaimsForTests,
  claimDownload,
  watchModelDownload,
  type DownloadOutcome,
  type DownloadTiming,
} from "../../../src/bot/commands/whisper-model-download.js";
import {
  DOWNLOADING,
  FAILED,
  INSTALLED,
  instantTiming,
  statusResult,
} from "./whisper-model.fixtures.js";

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

type MockedClient = SttServiceClient & {
  status: ReturnType<typeof vi.fn>;
};

/** Returns the scripted status results in call order, then repeats the last one. */
function scriptedClient(results: SttServiceResult<SttServiceStatus>[]): MockedClient {
  const queue = [...results];
  return {
    status: vi.fn(async () =>
      queue.length > 1 ? (queue.shift() as SttServiceResult<SttServiceStatus>) : queue[0],
    ),
    download: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    apply: vi.fn().mockResolvedValue({ ok: false, reason: "apply_unavailable" }),
  };
}

const DOWNLOADING_VIEW: ModelStatus = { state: { kind: "downloading" }, prewarmActive: false };
const UNAVAILABLE = { ok: false as const, reason: "network" as const };

function watchFor(
  client: SttServiceClient,
  timing: DownloadTiming,
  render: (view: ModelStatus, outcome: DownloadOutcome) => Promise<void>,
  isWatching: () => boolean = () => true,
) {
  return {
    model: "medium" as const,
    client,
    timing,
    initial: DOWNLOADING_VIEW,
    isWatching,
    render,
  };
}

beforeEach(() => {
  setRuntimeLocale("en");
  __resetDownloadClaimsForTests();
});

afterEach(() => {
  __resetDownloadClaimsForTests();
  resetRuntimeLocale();
});

describe("download claims", () => {
  it("allows only one active download per model until the watch ends", async () => {
    const render = vi.fn().mockResolvedValue(undefined);
    expect(claimDownload("medium")).toBe(true);
    expect(claimDownload("medium")).toBe(false);

    await watchModelDownload(watchFor(scriptedClient([INSTALLED]), instantTiming(), render));

    expect(claimDownload("medium")).toBe(true);
  });
});

describe("watchModelDownload", () => {
  it("stops with installed once the service reports the model installed", async () => {
    const client = scriptedClient([DOWNLOADING, DOWNLOADING, INSTALLED]);
    const timing = { sleep: vi.fn(async () => {}) };
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(watchFor(client, timing, render));

    expect(render.mock.calls.map(([, outcome]) => outcome)).toEqual(["installed"]);
    expect(client.status).toHaveBeenCalledTimes(3);
    expect(timing.sleep).toHaveBeenCalledWith(DOWNLOAD_POLL_INTERVAL_MS);
  });

  it("stops with failed once the service reports a download error", async () => {
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(watchFor(scriptedClient([FAILED]), instantTiming(), render));

    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.calls[0][0].state).toMatchObject({
      kind: "not_installed",
      downloadError: "disk full",
    });
    expect(render.mock.calls[0][1]).toBe("failed");
  });

  it("stops when the model is no longer reported", async () => {
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(watchFor(scriptedClient([statusResult([])]), instantTiming(), render));

    expect(render.mock.calls.map(([, outcome]) => outcome)).toEqual(["gone"]);
  });

  it("renders only when the reported state changes", async () => {
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(
      watchFor(
        scriptedClient([DOWNLOADING, UNAVAILABLE, UNAVAILABLE, INSTALLED]),
        instantTiming(),
        render,
      ),
    );

    expect(render.mock.calls.map(([view, outcome]) => [view.state.kind, outcome])).toEqual([
      ["unavailable", "continue"],
      ["installed", "installed"],
    ]);
  });

  it("gives up after the bounded duration and reports a timeout", async () => {
    const timing = { sleep: vi.fn(async () => {}) };
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(watchFor(scriptedClient([DOWNLOADING]), timing, render));

    expect(render).toHaveBeenLastCalledWith(expect.anything(), "timeout");
    expect(timing.sleep).toHaveBeenCalledTimes(DOWNLOAD_POLL_MAX_MS / DOWNLOAD_POLL_INTERVAL_MS);
  });

  it("stops quietly without polling when the menu is no longer open", async () => {
    const client = scriptedClient([INSTALLED]);
    const render = vi.fn().mockResolvedValue(undefined);
    claimDownload("medium");

    await watchModelDownload(watchFor(client, instantTiming(), render, () => false));

    expect(client.status).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });
});
