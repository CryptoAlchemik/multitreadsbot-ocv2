import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { convertAudio } from "../../src/tts/audio-converter.js";
import { pcmToWav } from "../../src/tts/client.js";

const SAMPLE_RATE = 24000;
const TONE_HZ = 440;
const DURATION_SEC = 1;
// Measured: a 300 s pipe-output m4a gives thousands of decode errors; 120 s decodes clean.
const LONG_DURATION_SEC = 300;

function isFfmpegAvailable(): boolean {
  try {
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function createSineWav(durationSec = DURATION_SEC): Buffer {
  const sampleCount = SAMPLE_RATE * durationSec;
  const pcm = Buffer.alloc(sampleCount * 2);
  for (let index = 0; index < sampleCount; index++) {
    const sample = Math.round(Math.sin((2 * Math.PI * TONE_HZ * index) / SAMPLE_RATE) * 12000);
    pcm.writeInt16LE(sample, index * 2);
  }
  return pcmToWav(pcm, SAMPLE_RATE);
}

function hasMp3Magic(buffer: Buffer): boolean {
  const isId3 = buffer.subarray(0, 3).toString("ascii") === "ID3";
  const isFrameSync = buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
  return isId3 || isFrameSync;
}

describe.skipIf(!isFfmpegAvailable())("convertAudio - real ffmpeg integration", () => {
  const wav = createSineWav();

  it("converts a WAV sine wave to mp3", async () => {
    const result = await convertAudio(wav, "audio/wav", "mp3");

    expect(hasMp3Magic(result.buffer)).toBe(true);
    expect(result.mimeType).toBe("audio/mpeg");
    expect(result.filename).toBe("assistant-reply.mp3");
    writeCheckFile(result.filename, result.buffer);
  });

  it("converts a WAV sine wave to m4a (ftyp box at offset 4)", async () => {
    const result = await convertAudio(wav, "audio/wav", "m4a");

    expect(result.buffer.subarray(4, 8).toString("ascii")).toBe("ftyp");
    expect(result.mimeType).toBe("audio/mp4");
    expect(result.filename).toBe("assistant-reply.m4a");
    writeCheckFile(result.filename, result.buffer);
  });

  it("writes a long album m4a that decodes with no error output", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "album-m4a-integration-"));
    const result = await convertAudio(createSineWav(LONG_DURATION_SEC), "audio/wav", "m4a", { seekableOutput: true, tempDir });
    rmSync(tempDir, { recursive: true, force: true });

    expect(decodeErrorOutput(result.buffer)).toBe("");
  }, 60_000);

  it("converts a WAV sine wave to ogg (OggS capture pattern)", async () => {
    const result = await convertAudio(wav, "audio/wav", "ogg");

    expect(result.buffer.subarray(0, 4).toString("ascii")).toBe("OggS");
    expect(result.mimeType).toBe("audio/ogg");
    expect(result.filename).toBe("assistant-reply.ogg");
    writeCheckFile(result.filename, result.buffer);
  });
});

function decodeErrorOutput(m4a: Buffer): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), "m4a-decode-check-"));
  try {
    const filePath = path.join(directory, "check.m4a");
    writeFileSync(filePath, m4a);
    const result = spawnSync(process.env.FFMPEG_PATH || "ffmpeg", ["-v", "error", "-i", filePath, "-f", "null", "-"], { encoding: "utf8" });
    return `${result.stderr}`.trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// Manual inspection hook: when TTS_CHECK_DIR is set, each converted file is written there
// so it can be opened in a player. Unset in CI, so it is a no-op by default.
function writeCheckFile(filename: string, buffer: Buffer): void {
  const dir = process.env.TTS_CHECK_DIR;
  if (!dir) {
    return;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, filename), buffer);
}
