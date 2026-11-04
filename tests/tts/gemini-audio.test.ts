import { describe, expect, it } from "vitest";
import {
  assertNotTruncated,
  collectInlineAudio,
  TtsTruncatedError,
} from "../../src/tts/gemini-audio.js";

function b64(bytes: number[]): string {
  return Buffer.from(bytes).toString("base64");
}

describe("collectInlineAudio", () => {
  it("returns null when no part carries audio data", () => {
    expect(collectInlineAudio([{}, { mimeType: "audio/wav" }], "audio/wav")).toBeNull();
  });

  it("concatenates every audio part in order, not only the first", () => {
    const result = collectInlineAudio(
      [
        { mimeType: "audio/L16;rate=24000", data: b64([1, 2]) },
        { data: b64([3, 4]) },
        { data: "" },
        { data: b64([5]) },
      ],
      "audio/wav",
    );

    expect(result?.mimeType).toBe("audio/L16;rate=24000");
    expect(result?.data).toEqual(Buffer.from([1, 2, 3, 4, 5]));
  });

  it("uses the default mime type when the provider omits it", () => {
    const result = collectInlineAudio([{ data: b64([9]) }], "audio/mpeg");
    expect(result?.mimeType).toBe("audio/mpeg");
  });
});

describe("assertNotTruncated", () => {
  it.each(["MAX_TOKENS", "LENGTH", "max_tokens"])("throws TtsTruncatedError for %s", (reason) => {
    expect(() => assertNotTruncated(reason)).toThrow(TtsTruncatedError);
  });

  it.each([undefined, "STOP", "SAFETY"])("does not throw for %s", (reason) => {
    expect(() => assertNotTruncated(reason)).not.toThrow();
  });
});
