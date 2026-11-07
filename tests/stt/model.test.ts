import { describe, expect, it } from "vitest";
import {
  DEFAULT_STT_SETTINGS,
  isSttModelId,
  parseSttIdleMinutes,
} from "../../src/stt/model.js";

describe("STT model settings", () => {
  it("defaults to small, prewarm off and 100 idle minutes", () => {
    expect(DEFAULT_STT_SETTINGS).toEqual({ model: "small", prewarm: false, idleMinutes: 100 });
  });

  it("accepts only the whisper-stt service model ids", () => {
    expect(isSttModelId("small")).toBe(true);
    expect(isSttModelId("medium")).toBe(true);
    expect(isSttModelId("large-v3-turbo")).toBe(true);
    expect(isSttModelId("whisper-large-v3-turbo")).toBe(false);
    expect(isSttModelId(undefined)).toBe(false);
  });

  it.each(["0", "100", "1000"])("accepts idle minutes %s", (input) => {
    expect(parseSttIdleMinutes(input)).toBe(Number(input));
  });

  it.each(["-1", "1001", "1.5", "abc", "", "   "])("rejects idle minutes %j", (input) => {
    expect(parseSttIdleMinutes(input)).toBeNull();
  });
});
