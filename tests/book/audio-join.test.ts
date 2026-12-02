import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { pcmToWav } from "../../src/tts/client.js";
import { config } from "../../src/config.js";
import {
  concatWavToPcm,
  encodePcmToOgg,
  parseWavInfo,
} from "../../src/book/audio-join.js";

// Skips real-ffmpeg tests when no ffmpeg binary is installed (e.g. the GitHub ubuntu-latest runner).
const hasFfmpeg = spawnSync(config.tts.ffmpegPath || "ffmpeg", ["-version"]).status === 0;

describe("audio-join", () => {
  describe("parseWavInfo", () => {
    it("parses valid 24kHz mono 16-bit WAV header", () => {
      // 1 second of audio = 24000 samples * 2 bytes = 48000 bytes
      const pcm = Buffer.alloc(48000, 1);
      const wav = pcmToWav(pcm, 24000);

      const info = parseWavInfo(wav);
      expect(info.sampleRate).toBe(24000);
      expect(info.channels).toBe(1);
      expect(info.bitsPerSample).toBe(16);
      expect(info.dataOffset).toBe(44);
      expect(info.dataLength).toBe(48000);
      expect(info.durationSec).toBeCloseTo(1.0, 3);
    });

    it("throws on truncated or invalid headers", () => {
      expect(() => parseWavInfo(Buffer.from("RIFF123"))).toThrow("buffer too small");
      expect(() => parseWavInfo(Buffer.alloc(44, 0))).toThrow("missing RIFF/WAVE header");

      // Corrupted chunk
      const badRiff = Buffer.from("RIFF0000WAVEfmt 00000000data0000");
      expect(() => parseWavInfo(badRiff)).toThrow();
    });
  });

  describe("concatWavToPcm", () => {
    it("returns empty buffer when wav array is empty", () => {
      expect(concatWavToPcm([])).toEqual(Buffer.alloc(0));
    });

    it("extracts PCM without silence when single WAV is provided", () => {
      const pcm = Buffer.from([1, 2, 3, 4]);
      const wav = pcmToWav(pcm, 24000);

      const result = concatWavToPcm([wav], 400);
      expect(result).toEqual(pcm);
    });

    it("joins two WAVs with exact 400ms silence", () => {
      const pcm1 = Buffer.from([10, 20]);
      const pcm2 = Buffer.from([30, 40]);
      const wav1 = pcmToWav(pcm1, 24000);
      const wav2 = pcmToWav(pcm2, 24000);

      // 400ms at 24000 Hz, 1 channel, 16-bit (2 bytes/sample):
      // 24000 * 0.4 = 9600 samples = 19200 bytes
      const silenceBytes = 9600 * 2;
      const result = concatWavToPcm([wav1, wav2], 400);

      expect(result.length).toBe(pcm1.length + silenceBytes + pcm2.length);
      expect(result.subarray(0, pcm1.length)).toEqual(pcm1);
      // Silence section
      expect(
        result
          .subarray(pcm1.length, pcm1.length + silenceBytes)
          .every((b) => b === 0),
      ).toBe(true);
      // Second PCM section
      expect(result.subarray(pcm1.length + silenceBytes)).toEqual(pcm2);
    });

    it("joins without silence when silenceMs is 0", () => {
      const pcm1 = Buffer.from([1, 2]);
      const pcm2 = Buffer.from([3, 4]);
      const wav1 = pcmToWav(pcm1, 24000);
      const wav2 = pcmToWav(pcm2, 24000);

      const result = concatWavToPcm([wav1, wav2], 0);
      expect(result).toEqual(Buffer.concat([pcm1, pcm2]));
    });
  });

  describe.skipIf(!hasFfmpeg)("encodePcmToOgg", () => {
    it("encodes PCM to valid Ogg/Opus buffer", async () => {
      // 0.2 seconds of silence = 4800 samples = 9600 bytes
      const pcm = Buffer.alloc(9600, 0);
      const ogg = await encodePcmToOgg(pcm, 24000);

      expect(ogg.length).toBeGreaterThan(0);
      // Ogg magic header is "OggS"
      expect(ogg.subarray(0, 4).toString("ascii")).toBe("OggS");
    });
  });
});
