import { describe, expect, test, vi } from "vitest";
import { createProgressThrottler } from "../../../src/bot/utils/progress-throttler.js";

describe("progress-throttler", () => {
  test("batches progress messages into single chunks with 7 tail lines within interval", async () => {
    const sent: string[] = [];
    const throttler = createProgressThrottler(async (msg) => {
      sent.push(msg);
    }, 50);

    await throttler.push("line 1\nline 2");
    await throttler.push("line 3");

    expect(sent).toEqual([]);

    await new Promise((r) => setTimeout(r, 80));

    expect(sent.length).toBe(1);
    expect(sent[0]).toContain("line 1");
    expect(sent[0]).toContain("line 2");
    expect(sent[0]).toContain("line 3");
  });

  test("flush sends all pending lines immediately with attached log", async () => {
    const sent: string[] = [];
    const throttler = createProgressThrottler(async (msg, file) => {
      sent.push(msg);
      expect(file?.filename).toBe("restore.log");
    }, 5000);

    await throttler.push("first line");
    await throttler.flush();

    expect(sent.length).toBe(1);
    expect(sent[0]).toContain("first line");
  });
});
