import { describe, expect, it } from "vitest";
import {
  assertNotTruncated,
  collectInlineAudio,
  TtsInvalidAudioError,
  TtsTruncatedError,
} from "../../src/tts/gemini-audio.js";
import { parseWavInfo, pcmToWav } from "../../src/tts/wav.js";

function b64(bytes: number[]): string {
  return Buffer.from(bytes).toString("base64");
}

/** A 16-bit mono WAV of the given duration at the given sample rate. */
function wavB64(seconds: number, sampleRate = 24000): string {
  const pcm = Buffer.alloc(Math.round(seconds * sampleRate) * 2, 1);
  return pcmToWav(pcm, sampleRate).toString("base64");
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

  it("joins WAV parts into one WAV with a single header and the summed duration", () => {
    const result = collectInlineAudio(
      [
        { mimeType: "audio/wav", data: wavB64(2) },
        { mimeType: "audio/wav", data: wavB64(2) },
      ],
      "audio/wav",
    );

    expect(result?.mimeType).toBe("audio/wav");
    const info = parseWavInfo(result!.data);
    expect(info.durationSec).toBeCloseTo(4, 2);
    expect(info.sampleRate).toBe(24000);
    expect(result!.data.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(result!.data.indexOf(Buffer.from("RIFF"), 4)).toBe(-1);
  });

  it("returns a single WAV part unchanged", () => {
    const wav = wavB64(1.5);
    const result = collectInlineAudio([{ mimeType: "audio/wav", data: wav }], "audio/wav");

    expect(result?.data).toEqual(Buffer.from(wav, "base64"));
  });

  it("rejects WAV parts with mismatched sample rates", () => {
    expect(() =>
      collectInlineAudio(
        [
          { mimeType: "audio/wav", data: wavB64(1, 24000) },
          { mimeType: "audio/wav", data: wavB64(1, 16000) },
        ],
        "audio/wav",
      ),
    ).toThrow(TtsInvalidAudioError);
  });

  it("rejects a mix of WAV and raw PCM parts", () => {
    expect(() =>
      collectInlineAudio(
        [{ mimeType: "audio/wav", data: wavB64(1) }, { mimeType: "audio/L16;rate=24000", data: b64([1, 2]) }],
        "audio/wav",
      ),
    ).toThrow(TtsInvalidAudioError);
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
