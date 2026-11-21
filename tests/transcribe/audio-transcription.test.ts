import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ provider: "local", duration: "300\n" }));
const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:child_process")>(),
  execFile: execFileMock,
}));
vi.mock("../../src/settings/manager.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/settings/manager.js")>(),
  getSttSettings: () => ({ provider: state.provider, model: "small" }),
}));

import { transcribeDownloadedMedia } from "../../src/transcribe/audio-transcription.js";
import { GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES, LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES } from "../../src/transcribe/audio-extraction.js";

describe("transcribeDownloadedMedia", () => {
  afterEach(() => {
    state.provider = "local";
    state.duration = "300\n";
  });

  it("allows a Google track at exactly 600 seconds using probed duration", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-duration-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    state.provider = "google";
    state.duration = "600\n";
    execFileMock.mockImplementation((_file: string, _args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: state.duration, stderr: "" }));
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "full track" });
    try {
      await expect(transcribeDownloadedMedia(source, "track.mp3", {}, { transcribeAudio })).resolves.toEqual({ text: "full track" });
      expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "track.mp3", { durationSeconds: 600, timeoutMs: expect.any(Number) });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects Google audio over 600 seconds and removes the temporary workspace", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-duration-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    state.provider = "google";
    state.duration = "600.01\n";
    execFileMock.mockImplementation((_file: string, _args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: state.duration, stderr: "" }));
    const transcribeAudio = vi.fn();
    try {
      await expect(transcribeDownloadedMedia(source, "track.mp3", {}, { transcribeAudio })).rejects.toThrow("600 second limit");
      expect(transcribeAudio).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("cleans extraction workspace when the source has no audio track", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-video-empty-"));
    const source = join(directory, "video.mp4");
    await writeFile(source, "video");
    const destinationSeen: string[] = [];
    try {
      await expect(transcribeDownloadedMedia(source, "video.mp4", {}, {
        transcribeAudio: vi.fn(),
        extractAudio: async (_input, destination) => {
          destinationSeen.push(destination);
          throw new Error("Audio extraction failed");
        },
      })).rejects.toThrow("Audio extraction failed");
      expect(destinationSeen).toHaveLength(1);
      expect((await readdir(tmpdir())).some((name) => name.startsWith("transcribe-audio-") && destinationSeen[0]?.includes(name))).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("allows local video extraction above Google's cap while passing a bounded local cap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-local-video-cap-"));
    const source = join(directory, "video.mp4");
    await writeFile(source, "video");
    let destination = "";
    const extractAudio = vi.fn(async (_input: string, output: string) => {
      destination = output;
      await writeFile(output, "audio");
    });
    execFileMock.mockImplementation((_file: string, _args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: "30\n", stderr: "" }));
    try {
      await transcribeDownloadedMedia(source, "video.mp4", {}, { transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }), extractAudio });
      expect(LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES).toBeGreaterThan(GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES);
      expect(destination).toContain("transcribe-audio-");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("passes probed extracted duration to local STT", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-local-duration-"));
    const source = join(directory, "video.mp4");
    await writeFile(source, "video");
    state.duration = "47\n";
    execFileMock.mockImplementation((_file: string, _args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: state.duration, stderr: "" }));
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "ok" });
    try {
      await transcribeDownloadedMedia(source, "video.mp4", {}, {
        transcribeAudio,
        extractAudio: async (_input, output) => writeFile(output, "audio"),
      });
      expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "video.ogg", { durationSeconds: 47, timeoutMs: 124_000 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
