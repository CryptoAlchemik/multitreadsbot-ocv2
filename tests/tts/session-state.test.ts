import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  flushTtsSessionState,
  getPendingTtsReply,
  initTtsSessionState,
  isSessionTtsEnabled,
  registerPendingTtsReply,
  resetTtsSessionState,
  setSessionTtsEnabled,
} from "../../src/tts/session-state.js";

const route = { serverId: "default", sessionId: "session-1" };

describe("tts/session-state persistence", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    resetTtsSessionState();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tts-state-"));
    file = path.join(dir, "tts-state.json");
  });

  afterEach(() => {
    resetTtsSessionState();
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("restores pending replies and session mode after a restart", () => {
    initTtsSessionState(file);
    const token = registerPendingTtsReply({ route, chatId: 5, threadId: 9, text: "hello" });
    setSessionTtsEnabled(route, true);
    flushTtsSessionState();

    resetTtsSessionState();
    expect(getPendingTtsReply(token)).toBeUndefined();

    initTtsSessionState(file);
    expect(getPendingTtsReply(token)).toMatchObject({
      route,
      chatId: 5,
      threadId: 9,
      text: "hello",
    });
    expect(isSessionTtsEnabled(route)).toBe(true);
  });

  it("drops replies older than the retention period and ignores a corrupt file", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    initTtsSessionState(file);
    const token = registerPendingTtsReply({ route, chatId: 1, threadId: null, text: "old" });
    flushTtsSessionState();

    resetTtsSessionState();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
    initTtsSessionState(file);
    expect(getPendingTtsReply(token)).toBeUndefined();

    resetTtsSessionState();
    fs.writeFileSync(file, "{not json");
    expect(() => initTtsSessionState(file)).not.toThrow();
  });

  it("keeps at most 300 pending replies", () => {
    const first = registerPendingTtsReply({ route, chatId: 1, threadId: null, text: "first" });
    for (let i = 0; i < 300; i += 1) {
      registerPendingTtsReply({ route, chatId: 1, threadId: null, text: `m${i}` });
    }
    expect(getPendingTtsReply(first)).toBeUndefined();
  });
});
