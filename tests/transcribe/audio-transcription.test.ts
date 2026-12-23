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
import { transcribeAudioInChunks, mergeAudioChunkTranscripts } from "../../src/transcribe/audio-chunk-transcription.js";
import { GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES, LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES } from "../../src/transcribe/audio-extraction.js";
import { SttServiceError } from "../../src/stt/service-error.js";

describe("transcribeDownloadedMedia", () => {
  afterEach(() => {
    state.provider = "local";
    state.duration = "300\n";
  });

  it("transcribes audio longer than a chunk limit sequentially and merges repeated overlap", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-long-audio-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    state.provider = "local";
    state.duration = "571\n";
    execFileMock.mockImplementation((_file: string, _args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: state.duration, stderr: "" }));
    const calls: number[] = [];
    const transcribeAudio = vi.fn(async (_audio: Buffer, _filename: string, options?: { durationSeconds?: number }) => {
      calls.push(options?.durationSeconds ?? 0);
      return { text: "transcript" };
    });
    try {
      await transcribeAudioInChunks(source, "track.mp3", {
        transcribeAudio,
        probeDuration: async () => 571,
        extractSegment: async (_input, destination) => writeFile(destination, "segment"),
      });
      expect(calls).toEqual([570, 6]);
      expect(transcribeAudio).toHaveBeenCalledTimes(2);
      expect(mergeAudioChunkTranscripts(["The quick brown fox jumps", "brown fox jumps over the fence."]))
        .toBe("The quick brown fox jumps over the fence.");
      expect(mergeAudioChunkTranscripts(["The phrase occurs at the start. unrelated tail", "phrase occurs at the start again"]))
        .toBe("The phrase occurs at the start. unrelated tail phrase occurs at the start again");
      expect(mergeAudioChunkTranscripts(["Earlier words. We will meet again", "we will meet again tomorrow"]))
        .toBe("Earlier words. We will meet again tomorrow");
      expect(mergeAudioChunkTranscripts(["We saw it yesterday. And later", "And later we left."]))
        .toBe("We saw it yesterday. And later we left.");
      expect(mergeAudioChunkTranscripts(["Start repeated words, then continue", "repeated words, then continue elsewhere."]))
        .toBe("Start repeated words, then continue elsewhere.");
      expect(mergeAudioChunkTranscripts(["hello repeated phrase", "repeated phrase world"]))
        .toBe("hello repeated phrase world");
      expect(mergeAudioChunkTranscripts(["go home", "home now"])).toBe("go home home now");
      expect(mergeAudioChunkTranscripts(["the next step is very important", "important work begins now"]))
        .toBe("the next step is very important important work begins now");
      expect(mergeAudioChunkTranscripts(["Wait, really?!", "really, yes."]))
        .toBe("Wait, really?! really, yes.");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("retries a transient chunk failure without losing earlier chunk text", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-retry-chunk-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    let attempts = 0;
    try {
      await expect(transcribeAudioInChunks(source, "track.mp3", {
        probeDuration: async () => 571,
        extractSegment: async (_input, destination) => writeFile(destination, "segment"),
        transcribeAudio: async () => {
          attempts += 1;
          if (attempts === 2) throw new SttServiceError("unreachable", "network unavailable");
          return { text: attempts === 1 ? "first" : "second" };
        },
      })).resolves.toEqual({ text: "first second" });
      expect(attempts).toBe(3);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("does not probe duration for known short audio under the baseline", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-baseline-no-probe-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    const probeDuration = vi.fn();
    try {
      await expect(transcribeDownloadedMedia(source, "track.mp3", { durationSeconds: 20 }, {
        transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }), probeDuration,
      })).resolves.toEqual({ text: "ok" });
      expect(probeDuration).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps video audio on the audio-track extraction path", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-long-video-"));
    const source = join(directory, "video.mp4");
    await writeFile(source, "video");
    const extractedFrom: string[] = [];
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "spoken" });
    try {
      await transcribeDownloadedMedia(source, "video.mp4", {}, {
        transcribeAudio,
        probeDuration: async () => 700,
        extractAudio: async (input, destination) => {
          extractedFrom.push(input);
          await writeFile(destination, "audio");
        },
        extractSegment: async (_input, destination) => {
          await writeFile(destination, "chunk");
        },
        readAudio: async () => Buffer.from("chunk"),
      });
      expect(extractedFrom).toEqual([source]);
      expect(transcribeAudio).toHaveBeenCalledTimes(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("probes container streams instead of trusting an unknown video filename extension", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-unknown-video-"));
    const source = join(directory, "upload.bin");
    await writeFile(source, "video");
    const extractAudio = vi.fn(async (_input: string, output: string) => writeFile(output, "audio"));
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "spoken" });
    const ffprobe = vi.fn((_file: string, args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => {
      callback(null, { stdout: args.includes("stream=codec_type") ? "video\naudio\n" : "300\n", stderr: "" });
    });
    execFileMock.mockImplementation(ffprobe);
    try {
      await transcribeDownloadedMedia(source, "upload.bin", {}, { transcribeAudio, extractAudio, probeDuration: async () => 30 });
      expect(extractAudio).toHaveBeenCalledOnce();
      expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "upload.ogg", expect.objectContaining({ durationSeconds: 30 }));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("runs ffprobe, not ffmpeg, when the configured ffmpeg path has no .exe suffix", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-ffprobe-binary-"));
    const source = join(directory, "upload.bin");
    await writeFile(source, "video");
    const executables: string[] = [];
    execFileMock.mockImplementation((file: string, args: readonly string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) => {
      executables.push(file);
      callback(null, { stdout: args.includes("stream=codec_type") ? "video\n" : "300\n", stderr: "" });
    });
    try {
      await transcribeDownloadedMedia(source, "upload.bin", {}, {
        transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }),
        extractAudio: async (_input, output) => writeFile(output, "audio"),
        probeDuration: async () => 30,
      });
      expect(executables).toEqual(["ffprobe"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("chunks Google audio into requests within the provider duration limit", async () => {
    state.provider = "google";
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "segment" });
    const extractSegment = vi.fn(async (_source: string, destination: string) => writeFile(destination, "segment"));
    await expect(transcribeAudioInChunks("recording.mp3", "recording.mp3", {
      transcribeAudio,
      probeDuration: async () => 601,
      extractSegment,
    })).resolves.toEqual({ text: "segment segment" });
    expect(extractSegment).toHaveBeenCalledTimes(2);
    expect(transcribeAudio).toHaveBeenCalledTimes(2);
  });

  it("fails closed on an oversized encoded segment instead of silently truncating it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-encoded-chunk-limit-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    const durations: number[] = [];
    try {
      const transcribeAudio = vi.fn().mockResolvedValue({ text: "ok" });
      await expect(transcribeAudioInChunks(source, "track.mp3", {
        transcribeAudio,
        probeDuration: async () => 571,
        extractSegment: async (_source, destination, _start, duration) => {
          durations.push(duration);
          await writeFile(destination, Buffer.alloc(duration > 100 ? LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES + 1 : 10));
        },
      })).rejects.toThrow("refusing potentially truncated audio");
      expect(durations).toEqual([570]);
      expect(transcribeAudio).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("allows a Google track at exactly 600 seconds using probed duration", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-duration-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    state.provider = "google";
    state.duration = "600\n";
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "full track" });
    try {
      await expect(transcribeDownloadedMedia(source, "track.mp3", {}, { transcribeAudio, probeDuration: async () => 570 })).resolves.toEqual({ text: "full track" });
      expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "track.mp3", { durationSeconds: 570, timeoutMs: expect.any(Number) });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps the baseline direct audio route free of duration probing", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-baseline-route-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    const probeDuration = vi.fn();
    try {
      await expect(transcribeDownloadedMedia(source, "track.mp3", { durationSeconds: 20 }, {
        transcribeAudio: vi.fn().mockResolvedValue({ text: "ok" }), probeDuration,
      })).resolves.toEqual({ text: "ok" });
      expect(probeDuration).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("keeps Google chunks within its 600-second limit", async () => {
    const directory = await mkdtemp(join(tmpdir(), "transcribe-google-duration-"));
    const source = join(directory, "track.mp3");
    await writeFile(source, "audio");
    state.provider = "google";
    state.duration = "601\n";
    const transcribeAudio = vi.fn().mockResolvedValue({ text: "segment" });
    try {
      await expect(transcribeAudioInChunks(source, "track.mp3", {
      transcribeAudio,
      probeDuration: async () => 601,
      extractSegment: async (_source: string, destination: string, _start: number, duration: number) => {
        expect(duration).toBeLessThanOrEqual(600);
        await writeFile(destination, "segment");
      },
      })).resolves.toEqual({ text: "segment segment" });
      expect(transcribeAudio).toHaveBeenCalledTimes(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("enforces the maximum duration of every planned audio segment", async () => {
    state.provider = "local";
    const transcribeAudio = vi.fn();
    const extractSegment = vi.fn();
    await expect(transcribeAudioInChunks("recording.mp3", "recording.mp3", {
      transcribeAudio,
      probeDuration: async () => 1_000_000_000,
      extractSegment,
    })).rejects.toThrow("too many chunks");
    expect(extractSegment).not.toHaveBeenCalled();
    expect(transcribeAudio).not.toHaveBeenCalled();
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
        probeDuration: async () => 47,
      });
      expect(transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), "video.ogg", { durationSeconds: 47, timeoutMs: 265_000 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
