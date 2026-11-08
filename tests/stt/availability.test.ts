import { describe, expect, it, vi } from "vitest";
import { readModelStatus } from "../../src/stt/availability.js";
import { logger } from "../../src/utils/logger.js";
import type {
  SttModelState,
  SttServiceClient,
  SttServiceResult,
  SttServiceStatus,
} from "../../src/stt/service-client.js";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function clientReturning(result: SttServiceResult<SttServiceStatus>): SttServiceClient {
  return { status: vi.fn().mockResolvedValue(result), download: vi.fn(), apply: vi.fn() };
}

function entry(overrides: Partial<SttModelState> = {}): SttModelState {
  return { id: "medium", installed: false, downloading: false, downloadError: null, ...overrides };
}

function status(
  models: SttModelState[],
  downloadSupported = true,
  prewarmSupported: boolean | null = null,
): SttServiceResult<SttServiceStatus> {
  return { ok: true, value: { models, downloadSupported, prewarmSupported } };
}

describe("readModelStatus", () => {
  it("reports an installed model", async () => {
    const client = clientReturning(status([entry({ installed: true })]));

    expect(await readModelStatus(client, "medium")).toEqual({
      state: { kind: "installed" },
      prewarmActive: false,
    });
  });

  it("reports a model that the service is downloading", async () => {
    const client = clientReturning(status([entry({ downloading: true })]));

    expect((await readModelStatus(client, "medium")).state).toEqual({ kind: "downloading" });
  });

  it("reports a missing model with the download capability and the last download error", async () => {
    const client = clientReturning(status([entry({ downloadError: "disk full" })]));

    expect((await readModelStatus(client, "medium")).state).toEqual({
      kind: "not_installed",
      downloadSupported: true,
      downloadError: "disk full",
    });
  });

  it("reports a missing model without download capability", async () => {
    const client = clientReturning(status([entry()], false));

    expect((await readModelStatus(client, "medium")).state).toEqual({
      kind: "not_installed",
      downloadSupported: false,
      downloadError: null,
    });
  });

  it("reports unknown install state when the service does not report it", async () => {
    const client = clientReturning(status([entry({ installed: null })]));

    expect((await readModelStatus(client, "medium")).state).toEqual({ kind: "unknown" });
  });

  it("reports not listed when the service no longer lists the model", async () => {
    const client = clientReturning(status([entry({ id: "small", installed: true })]));

    expect((await readModelStatus(client, "medium")).state).toEqual({ kind: "not_listed" });
  });

  it("reports unavailable and logs a warning when the status cannot be read", async () => {
    const client = clientReturning({ ok: false, reason: "network" });

    expect(await readModelStatus(client, "medium")).toEqual({
      state: { kind: "unavailable" },
      prewarmActive: false,
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it("marks prewarm active only when the backend reports the prewarm capability", async () => {
    const client = clientReturning(status([entry({ installed: true })], true, true));

    expect((await readModelStatus(client, "medium")).prewarmActive).toBe(true);
  });
});
