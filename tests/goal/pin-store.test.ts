import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getGoalPin, removeGoalPin, setGoalPin } from "../../src/goal/pin-store.js";
import { setRuntimeMode } from "../../src/runtime/mode.js";

describe("goal/pin-store", () => {
  let tempHome: string;
  let pinFilePath: string;

  beforeEach(async () => {
    tempHome = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-goal-pins-"));
    pinFilePath = path.join(tempHome, "goal-pins.json");
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setRuntimeMode("installed");
  });

  afterEach(async () => {
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(tempHome, { recursive: true, force: true });
  });

  it("returns null when no pin is stored", async () => {
    expect(await getGoalPin("global")).toBeNull();
  });

  it("stores and reads a pin per scope key", async () => {
    await setGoalPin("chat:1:thread:2", { sessionId: "ses_a", messageId: 10 });
    await setGoalPin("chat:1:thread:3", { sessionId: "ses_b", messageId: 11 });

    expect(await getGoalPin("chat:1:thread:2")).toEqual({ sessionId: "ses_a", messageId: 10 });
    expect(await getGoalPin("chat:1:thread:3")).toEqual({ sessionId: "ses_b", messageId: 11 });
  });

  it("persists pins as JSON in the app home without leaving a tmp file", async () => {
    await setGoalPin("global", { sessionId: "ses_a", messageId: 10 });

    const raw = JSON.parse(await readFile(pinFilePath, "utf-8")) as Record<string, unknown>;
    expect(raw).toEqual({ global: { sessionId: "ses_a", messageId: 10 } });
    await expect(readFile(`${pinFilePath}.tmp`, "utf-8")).rejects.toThrow();
  });

  it("removes only the requested scope pin", async () => {
    await setGoalPin("global", { sessionId: "ses_a", messageId: 10 });
    await setGoalPin("other", { sessionId: "ses_b", messageId: 11 });

    await removeGoalPin("global");

    expect(await getGoalPin("global")).toBeNull();
    expect(await getGoalPin("other")).toEqual({ sessionId: "ses_b", messageId: 11 });
  });

  it("treats a corrupted pin file as empty", async () => {
    await writeFile(pinFilePath, "{not json");

    expect(await getGoalPin("global")).toBeNull();
    await setGoalPin("global", { sessionId: "ses_a", messageId: 10 });
    expect(await getGoalPin("global")).toEqual({ sessionId: "ses_a", messageId: 10 });
  });
});
