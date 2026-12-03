import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("../../src/config.js", () => ({
  config: {
    tts: {
      audioFormat: "mp3",
      audioFormatInvalidValue: null,
      ffmpegPath: "ffmpeg-test-bin",
    },
    telegram: { token: "test", allowedUserId: 0, proxyUrl: "" },
    opencode: {
      apiUrl: "http://localhost:4096",
      username: "opencode",
      password: "",
      model: { provider: "test", modelId: "test" },
    },
    server: { logLevel: "error" },
    bot: {
      sessionsListLimit: 10,
      projectsListLimit: 10,
      commandsListLimit: 10,
      scheduledTasksPollIntervalSec: 30,
      locale: "en",
      serviceMessagesIntervalSec: 5,
      hideThinkingMessages: false,
      hideToolCallMessages: false,
      messageFormatMode: "markdown",
    },
    files: { maxFileSizeKb: 100 },
    stt: { apiUrl: "", apiKey: "", model: "whisper-large-v3-turbo", language: "" },
  },
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

import { spawn } from "node:child_process";
import type { TtsAudioFormat } from "../../src/config.js";
import { convertAudio } from "../../src/tts/audio-converter.js";
import { logger } from "../../src/utils/logger.js";

interface FakeChild extends EventEmitter {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: ReturnType<typeof vi.fn>;
}

const WAV_MIME = "audio/wav";
const MP3_MIME = "audio/mpeg";

function createFakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn();
  return child;
}

async function finishChild(
  child: FakeChild,
  options: { code?: number; stdout?: Buffer; stderr?: string } = {},
): Promise<void> {
  if (options.stdout) {
    child.stdout.end(options.stdout);
  } else {
    child.stdout.end();
  }
  if (options.stderr) {
    child.stderr.end(options.stderr);
  } else {
    child.stderr.end();
  }
  await new Promise((resolve) => setImmediate(resolve));
  child.emit("close", options.code ?? 0);
}

describe("convertAudio", () => {
  let child: FakeChild;

  beforeEach(() => {
    child = createFakeChild();
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("converts WAV to mp3 with libmp3lame and pipe input/output", async () => {
    // Arrange
    const input = Buffer.from("wav-bytes");
    const output = Buffer.from("mp3-bytes");

    // Act
    const pending = convertAudio(input, WAV_MIME, "mp3");
    await finishChild(child, { stdout: output });
    const result = await pending;

    // Assert
    expect(spawn).toHaveBeenCalledWith(
      "ffmpeg-test-bin",
      expect.arrayContaining(["-i", "pipe:0", "-c:a", "libmp3lame", "-f", "mp3", "pipe:1"]),
      expect.objectContaining({ stdio: ["pipe", "pipe", "pipe"] }),
    );
    expect(result).toEqual({
      buffer: output,
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });
  });

  it("converts to m4a with AAC in a pipe-safe fragmented mp4", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "m4a");
    await finishChild(child, { stdout: Buffer.from("m4a-bytes") });

    // Act
    const result = await pending;

    // Assert
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).toEqual(expect.arrayContaining(["-c:a", "aac"]));
    expect(args).toEqual(expect.arrayContaining(["-movflags", "frag_keyframe+empty_moov"]));
    expect(args).toEqual(expect.arrayContaining(["-f", "mp4"]));
    expect(args.at(-1)).toBe("pipe:1");
    expect(result.filename).toBe("assistant-reply.m4a");
    expect(result.mimeType).toBe("audio/mp4");
  });

  it("uses the caller's audio bitrate for m4a instead of the default", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "m4a", { audioBitrate: 24_500 });
    await finishChild(child, { stdout: Buffer.from("m4a-bytes") });

    // Act
    await pending;

    // Assert
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).toEqual(expect.arrayContaining(["-b:a", "24500"]));
    expect(args).not.toContain("128k");
  });

  it("converts to ogg with libopus", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "ogg");
    await finishChild(child, { stdout: Buffer.from("OggS-bytes") });

    // Act
    const result = await pending;

    // Assert
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).toEqual(expect.arrayContaining(["-c:a", "libopus", "-f", "ogg"]));
    expect(result).toEqual({
      buffer: Buffer.from("OggS-bytes"),
      filename: "assistant-reply.ogg",
      mimeType: "audio/ogg",
    });
  });

  it("writes the input bytes to ffmpeg stdin", async () => {
    // Arrange
    const input = Buffer.from([1, 2, 3, 4]);
    const received: Buffer[] = [];
    child.stdin.on("data", (chunk: Buffer) => received.push(chunk));

    // Act
    const pending = convertAudio(input, WAV_MIME, "ogg");
    await finishChild(child, { stdout: Buffer.from("out") });
    await pending;

    // Assert
    expect(Buffer.concat(received)).toEqual(input);
  });

  it("returns the input unchanged without spawning ffmpeg when already mp3", async () => {
    // Arrange
    const input = Buffer.from("already-mp3");

    // Act
    const result = await convertAudio(input, MP3_MIME, "mp3");

    // Assert
    expect(spawn).not.toHaveBeenCalled();
    expect(result).toEqual({
      buffer: input,
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });
  });

  it("rejects with ffmpeg stderr when the process exits non-zero", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("bad"), WAV_MIME, "m4a");

    // Act
    await finishChild(child, { code: 1, stderr: "Invalid data found when processing input" });

    // Assert
    await expect(pending).rejects.toThrow(
      "ffmpeg exited with code 1: Invalid data found when processing input",
    );
  });

  it("rejects when ffmpeg produces no output", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "ogg");

    // Act
    await finishChild(child, { code: 0 });

    // Assert
    await expect(pending).rejects.toThrow("ffmpeg produced no output");
  });

  it("rejects when the ffmpeg binary cannot be started", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "mp3");

    // Act
    child.emit(
      "error",
      Object.assign(new Error("spawn ffmpeg-test-bin ENOENT"), { code: "ENOENT" }),
    );

    // Assert
    await expect(pending).rejects.toThrow("ENOENT");
  });

  it("kills ffmpeg and rejects when conversion exceeds the timeout", async () => {
    // Arrange
    vi.useFakeTimers();
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "mp3");
    const assertion = expect(pending).rejects.toThrow("ffmpeg timed out after 60000ms");

    // Act
    await vi.advanceTimersByTimeAsync(60_000);

    // Assert
    await assertion;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("settles once: a close after timeout is ignored and kills only once", async () => {
    // Arrange
    vi.useFakeTimers();
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "mp3");
    const assertion = expect(pending).rejects.toThrow("ffmpeg timed out after 60000ms");
    await vi.advanceTimersByTimeAsync(60_000);
    await assertion;

    // Act
    child.stdout.end(Buffer.from("late-output"));
    child.stderr.end();
    child.emit("close", 0);
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it("logs and still rejects with the timeout when child.kill throws", async () => {
    // Arrange
    vi.useFakeTimers();
    child.kill.mockImplementation(() => {
      throw new Error("kill EPERM");
    });
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "mp3");
    const assertion = expect(pending).rejects.toThrow("ffmpeg timed out after 60000ms");

    // Act
    await vi.advanceTimersByTimeAsync(60_000);

    // Assert
    await assertion;
    expect(logger.debug).toHaveBeenCalledWith(
      "[TTS] Failed to kill ffmpeg process",
      expect.any(Error),
    );
  });

  it("suppresses EPIPE on stdin and reports the real exit code", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "ogg");
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });

    // Act
    child.stdin.emit("error", epipe);
    await finishChild(child, { code: 1, stderr: "Conversion failed" });

    // Assert
    await expect(pending).rejects.toThrow("ffmpeg exited with code 1: Conversion failed");
  });

  it("kills ffmpeg and rejects when stdout exceeds the size cap", async () => {
    // Arrange
    const pending = convertAudio(Buffer.from("wav"), WAV_MIME, "mp3");
    const assertion = expect(pending).rejects.toThrow("ffmpeg output exceeded 52428800 bytes");

    // Act
    child.stdout.write(Buffer.alloc(52_428_801));
    await new Promise((resolve) => setImmediate(resolve));

    // Assert
    await assertion;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("normalizes input MIME parameters and case before the no-op check", async () => {
    // Act
    const result = await convertAudio(Buffer.from("mp3"), "Audio/MP3; charset=binary", "mp3");

    // Assert
    expect(spawn).not.toHaveBeenCalled();
    expect(result.buffer).toEqual(Buffer.from("mp3"));
  });

  it.each<[string, TtsAudioFormat]>([
    ["audio/mp3", "mp3"],
    ["audio/mpeg", "mp3"],
    ["audio/x-m4a", "m4a"],
    ["audio/mp4", "m4a"],
    ["audio/ogg", "ogg"],
  ])("treats %s as already %s and skips ffmpeg", async (inputMime, targetFormat) => {
    // Act
    await convertAudio(Buffer.from("same"), inputMime, targetFormat);

    // Assert
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(["audio/wav", "audio/x-wav", "audio/wave"])(
    "converts %s input instead of treating it as a no-op",
    async (inputMime) => {
      // Arrange
      const pending = convertAudio(Buffer.from("wav"), inputMime, "mp3");

      // Act
      await finishChild(child, { stdout: Buffer.from("mp3-bytes") });

      // Assert
      await expect(pending).resolves.toMatchObject({ mimeType: "audio/mpeg" });
      expect(spawn).toHaveBeenCalledOnce();
    },
  );
});
