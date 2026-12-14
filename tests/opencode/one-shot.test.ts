import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  createMock: vi.fn(),
  getMock: vi.fn(),
  switchAgentMock: vi.fn(),
  switchModelMock: vi.fn(),
  promptMock: vi.fn(),
  removeMock: vi.fn(),
  waitMock: vi.fn(),
  getClientForScopeMock: vi.fn(),
  mkdirMock: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
  default: { mkdir: mocked.mkdirMock },
}));

vi.mock("../../src/server/client-scope.js", () => ({
  getClientForScope: mocked.getClientForScopeMock,
}));

vi.mock("../../src/scheduled-task/executor.js", () => ({
  waitForScheduledTaskResult: mocked.waitMock,
}));

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { runOneShotPrompt } from "../../src/opencode/one-shot.js";

const OPTIONS = {
  scopeKey: "-100123:555",
  directory: "/var/opt/opencode-scratch/transcribe",
  title: "Transcription",
  prompt: "Clean this up",
  selection: { agent: "build", providerID: "cliproxy", modelID: "m1", variant: "default" },
};

describe("runOneShotPrompt", () => {
  beforeEach(() => {
    mocked.getClientForScopeMock.mockResolvedValue({
      client: {
        session: {
          create: mocked.createMock,
          get: mocked.getMock,
          switchAgent: mocked.switchAgentMock,
          switchModel: mocked.switchModelMock,
          prompt: mocked.promptMock,
          remove: mocked.removeMock,
        },
      },
    });
    mocked.createMock.mockResolvedValue({
      id: "ses_tmp",
      location: { directory: OPTIONS.directory },
    });
    mocked.getMock.mockResolvedValue({ agent: "other", model: null });
    mocked.mkdirMock.mockResolvedValue(undefined);
    mocked.removeMock.mockResolvedValue(undefined);
    mocked.promptMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("creates the temp session in the configured directory and returns the assistant text", async () => {
    mocked.waitMock.mockResolvedValue("Cleaned text");

    const result = await runOneShotPrompt(OPTIONS);

    expect(mocked.mkdirMock).toHaveBeenCalledWith(OPTIONS.directory, { recursive: true });
    expect(mocked.createMock).toHaveBeenCalledWith({
      location: { directory: OPTIONS.directory },
      title: "Transcription",
    });
    expect(mocked.promptMock).toHaveBeenCalledWith({ sessionID: "ses_tmp", text: "Clean this up" });
    expect(result).toBe("Cleaned text");
  });

  it("passes attached files to the prompt and its own timeout to the wait", async () => {
    mocked.waitMock.mockResolvedValue("Seen");
    const files = [{ uri: "data:image/jpeg;base64,AAAA", name: "page.jpg" }];

    await runOneShotPrompt({ ...OPTIONS, files, timeoutMs: 1234 });

    expect(mocked.promptMock).toHaveBeenCalledWith({ sessionID: "ses_tmp", text: "Clean this up", files });
    expect(mocked.waitMock).toHaveBeenCalledWith(expect.anything(), "Transcription", "ses_tmp", OPTIONS.directory, 1234);
  });

  it("removes the temp session after success", async () => {
    mocked.waitMock.mockResolvedValue("ok");

    await runOneShotPrompt(OPTIONS);

    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "ses_tmp" });
  });

  it("removes the temp session even when the prompt fails", async () => {
    mocked.promptMock.mockRejectedValue(new Error("prompt rejected"));

    await expect(runOneShotPrompt(OPTIONS)).rejects.toThrow("prompt rejected");

    expect(mocked.removeMock).toHaveBeenCalledWith({ sessionID: "ses_tmp" });
  });

  it("does not fail the call when removing the temp session fails", async () => {
    mocked.waitMock.mockResolvedValue("ok");
    mocked.removeMock.mockRejectedValue(new Error("gone"));

    await expect(runOneShotPrompt(OPTIONS)).resolves.toBe("ok");
  });
});
