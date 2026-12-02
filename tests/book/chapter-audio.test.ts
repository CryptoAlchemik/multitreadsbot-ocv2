import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { config } from "../../src/config.js";
import { pcmToWav } from "../../src/tts/client.js";
import { encodePcmToOgg } from "../../src/book/audio-join.js";
import {
  isValidOggAudio,
  readCachedSubChunk,
  reconcileChapterCache,
  translatedSubChunkWavPath,
  validateSubChunkWav,
} from "../../src/book/chapter-audio.js";
import { BookSynthesisError } from "../../src/book/synth-validate.js";
import { useIsolatedScratchDir } from "../helpers/isolated-scratch.js";

// Skips real-ffmpeg tests when no ffmpeg binary is installed (e.g. the GitHub ubuntu-latest runner).
const hasFfmpeg = spawnSync(config.tts.ffmpegPath || "ffmpeg", ["-version"]).status === 0;

function makeWav(durationSec: number, sampleRate = 24000, channels = 1): Buffer {
  const pcm = Buffer.alloc(Math.round(durationSec * sampleRate) * 2 * channels, 1);
  return pcmToWav(pcm, sampleRate);
}

describe("chapter-audio", () => {
  it("uses distinct translated cache directories for different synthesis identities", async () => {
    const first = translatedSubChunkWavPath("/book", 0, 0, "identity-one");
    const second = translatedSubChunkWavPath("/book", 0, 0, "identity-two");
    expect(first).not.toBe(second);
    expect(first).toContain("identity-one");
  });
  describe.skipIf(!hasFfmpeg)("isValidOggAudio", () => {
    it("accepts a fully decodable OGG and rejects truncated OGG payload", async () => {
      const valid = await encodePcmToOgg(Buffer.alloc(24000 * 2, 0), 24000);

      await expect(isValidOggAudio(valid)).resolves.toBe(true);
      await expect(isValidOggAudio(valid.subarray(0, Math.floor(valid.length / 2)))).resolves.toBe(false);
    });
  });

  describe("validateSubChunkWav", () => {
    it("accepts valid WAV with duration matching text", () => {
      // Given: 300 characters, expected duration ~20s
      const text = "A".repeat(300);
      const wav = makeWav(18); // 18s >= 20 * 0.75 (15s)

      // When: validating the subchunk WAV
      const info = validateSubChunkWav(wav, text);

      // Then: returns valid WavInfo
      expect(info.sampleRate).toBe(24000);
      expect(info.durationSec).toBeCloseTo(18, 1);
    });

    it("rejects WAV with 0-byte PCM data", () => {
      // Given: text and WAV with 0 length data chunk
      const text = "Some dialogue here";
      const wav = makeWav(0);

      // When & Then: throws INVALID_AUDIO
      expect(() => validateSubChunkWav(wav, text)).toThrow(BookSynthesisError);
      expect(() => validateSubChunkWav(wav, text)).toThrowError(/too short|empty/i);
    });

    it("rejects WAV with wrong sample rate or format", () => {
      // Given: 16kHz WAV instead of 24kHz
      const text = "A".repeat(300);
      const wav = makeWav(20, 16000);

      // When & Then: throws INVALID_AUDIO
      expect(() => validateSubChunkWav(wav, text)).toThrow(BookSynthesisError);
    });

    it("rejects truncated WAV shorter than 75% expected duration", () => {
      // Given: 300 characters (expected 20s, min acceptable 15s) but audio is 10s
      const text = "A".repeat(300);
      const wav = makeWav(10);

      // When & Then: throws TRUNCATED
      try {
        validateSubChunkWav(wav, text);
        expect.unreachable("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BookSynthesisError);
        expect((err as BookSynthesisError).code).toBe("TRUNCATED");
      }
    });
  });

  describe("readCachedSubChunk and reconcileChapterCache", () => {
    const getTestDir = useIsolatedScratchDir();

    it("returns null and deletes corrupt cached file", async () => {
      // Given: a corrupt 0-byte file on disk
      const testDir = getTestDir();
      const filePath = path.join(testDir, "audio", "ch0-sub0.wav");
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, Buffer.from("not a real wav"));

      // When: readCachedSubChunk is called with text
      const result = await readCachedSubChunk(filePath, "Some real text here");

      // Then: returns null and file is removed
      expect(result).toBeNull();
      await expect(fs.access(filePath)).rejects.toThrow();
    });

    it("reconciles contiguous cached subchunks and finds firstMissingIndex", async () => {
      // Given: sub0 is valid, sub1 is corrupt, sub2 is valid
      const testDir = getTestDir();
      const audioDir = path.join(testDir, "audio");
      await fs.mkdir(audioDir, { recursive: true });

      const text0 = "A".repeat(300);
      const text1 = "B".repeat(300);
      const text2 = "C".repeat(300);

      const wav0 = makeWav(20);
      const wav2 = makeWav(20);

      await fs.writeFile(path.join(audioDir, "ch0-sub0.wav"), wav0);
      await fs.writeFile(path.join(audioDir, "ch0-sub1.wav"), Buffer.from("bad data"));
      await fs.writeFile(path.join(audioDir, "ch0-sub2.wav"), wav2);

      // When: reconciling cache for chapter 0 with 3 subchunks
      const { cachedWavs, firstMissingIndex } = await reconcileChapterCache(
        testDir,
        0,
        [text0, text1, text2],
      );

      // Then: only sub0 is contiguous valid, first missing is index 1, corrupt sub1 is deleted
      expect(cachedWavs).toHaveLength(1);
      expect(firstMissingIndex).toBe(1);
      await expect(fs.access(path.join(audioDir, "ch0-sub1.wav"))).rejects.toThrow();
    });
  });
});
