import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: spawnMock,
}));

import {
  GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES,
  LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES,
  extractFullAudioTrack,
} from "../../src/transcribe/audio-extraction.js";

describe("extractFullAudioTrack", () => {
  afterEach(() => {
    vi.useRealTimers();
    spawnMock.mockReset();
  });

  it("maps audio only and leaves duration untrimmed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-test-"));
    const destination = join(directory, "audio.ogg");
    try {
      const child = new EventEmitter();
      spawnMock.mockReturnValue(child);
      const extracting = extractFullAudioTrack("/usr/bin/ffmpeg", "/tmp/source.mp4", destination);
      await writeFile(destination, Buffer.from("ogg"));
      child.emit("close", 0);
      await extracting;
      expect(spawnMock).toHaveBeenCalledWith(
        "/usr/bin/ffmpeg",
        [
          "-nostdin",
          "-y",
          "-i",
          "/tmp/source.mp4",
          "-map",
          "0:a:0",
          "-vn",
          "-c:a",
          "libopus",
          "-f",
          "ogg",
          destination,
        ],
        { stdio: "ignore" },
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("supports the Google-specific 14 MiB extraction cap", async () => {
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    const extracting = extractFullAudioTrack(
      "ffmpeg",
      "input.mp4",
      "/tmp/google.ogg",
      GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES,
    );
    child.emit("close", 1);
    await expect(extracting).rejects.toThrow("Audio extraction failed");
    expect(spawnMock.mock.calls[0]?.[1]).not.toContain("-fs");
  });

  it("uses the larger bounded local audio safety cap by default", async () => {
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-local-cap-"));
    const destination = join(directory, "audio.ogg");
    try {
      const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination);
      await writeFile(destination, "audio");
      child.emit("close", 0);
      await extracting;
      expect(spawnMock.mock.calls[0]?.[1]).not.toContain(
        String(LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES),
      );
      expect(LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES).toBeGreaterThan(14 * 1024 * 1024);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails when the input has no usable audio stream", async () => {
    const process = new EventEmitter();
    spawnMock.mockReturnValue(process);
    const extracting = extractFullAudioTrack("ffmpeg", "/tmp/silent.mp4", "/tmp/audio.ogg");
    process.emit("close", 1);
    await expect(extracting).rejects.toThrow("Audio extraction failed");
  });

  it("kills ffmpeg and rejects when extraction times out", async () => {
    vi.useFakeTimers();
    const child = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> };
    child.kill = vi.fn();
    spawnMock.mockReturnValue(child);
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-timeout-"));
    const destination = join(directory, "audio.ogg");
    await writeFile(destination, "partial");
    const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    child.emit("close", null);
    await expect(extracting).rejects.toThrow(/timed out/i);
    await expect(readFile(destination)).rejects.toMatchObject({ code: "ENOENT" });
    await rm(directory, { recursive: true, force: true });
  });

  it("waits for ffmpeg close after SIGKILL before rejecting", async () => {
    vi.useFakeTimers();
    const child = new EventEmitter() as EventEmitter & { kill: ReturnType<typeof vi.fn> };
    child.kill = vi.fn();
    spawnMock.mockReturnValue(child);
    const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", "/tmp/audio-timeout-close.ogg");
    let settled = false;
    void extracting.catch(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(settled).toBe(false);
    child.emit("close", null);
    await expect(extracting).rejects.toThrow(/timed out/i);
  });

  it("rejects and removes output larger than the configured cap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-cap-"));
    const destination = join(directory, "audio.ogg");
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    try {
      const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination, 8);
      await writeFile(destination, Buffer.alloc(9));
      child.emit("close", 0);
      await expect(extracting).rejects.toThrow(/size limit/i);
      await expect(rm(destination)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects and removes output at the ffmpeg cap because it may be truncated", async () => {
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-boundary-"));
    const destination = join(directory, "audio.ogg");
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    try {
      const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination, 8);
      await writeFile(destination, Buffer.alloc(8));
      child.emit("close", 0);
      await expect(extracting).rejects.toThrow(/size limit/i);
      await expect(readFile(destination)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("accepts complete extracted audio one byte below the configured cap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-below-cap-"));
    const destination = join(directory, "audio.ogg");
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    try {
      const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination, 8);
      await writeFile(destination, Buffer.alloc(7));
      child.emit("close", 0);
      await expect(extracting).resolves.toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes partial output after ffmpeg exits with an error", async () => {
    const directory = await mkdtemp(join(tmpdir(), "extract-audio-error-"));
    const destination = join(directory, "audio.ogg");
    const child = new EventEmitter();
    spawnMock.mockReturnValue(child);
    try {
      const extracting = extractFullAudioTrack("ffmpeg", "input.mp4", destination);
      await writeFile(destination, "partial");
      child.emit("close", 1);
      await expect(extracting).rejects.toThrow("Audio extraction failed");
      await expect(rm(destination)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
