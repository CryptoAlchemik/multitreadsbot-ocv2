import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config, type TtsAudioFormat } from "../config.js";
import { logger } from "../utils/logger.js";

const STDERR_TAIL_CHARS = 500;

export interface ConvertedAudio {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

interface OutputSpec {
  filename: string;
  mimeType: string;
  args: string[];
}

const OUTPUT_SPECS: Record<TtsAudioFormat, OutputSpec> = {
  mp3: {
    filename: "assistant-reply.mp3",
    mimeType: "audio/mpeg",
    args: ["-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3"],
  },
  m4a: {
    filename: "assistant-reply.m4a",
    mimeType: "audio/mp4",
    // Fragmented MP4 is required because a pipe output cannot seek back to write the moov atom.
    args: ["-c:a", "aac", "-b:a", "128k", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"],
  },
  ogg: {
    filename: "assistant-reply.ogg",
    mimeType: "audio/ogg",
    args: ["-c:a", "libopus", "-b:a", "64k", "-f", "ogg"],
  },
};

const MIME_ALIASES: Record<string, string> = {
  "audio/mp3": "audio/mpeg",
  "audio/x-m4a": "audio/mp4",
  "audio/wave": "audio/wav",
  "audio/x-wav": "audio/wav",
};

const MIME_TO_FORMAT: Record<string, TtsAudioFormat> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
};

if (config.tts.audioFormatInvalidValue) {
  logger.warn(
    `[TTS] Invalid TTS_AUDIO_FORMAT "${config.tts.audioFormatInvalidValue}", falling back to mp3 (expected mp3, m4a or ogg)`,
  );
}

/**
 * Converts synthesized audio to the target format via ffmpeg (piped stdin/stdout).
 * Returns the input unchanged when it is already in the target format.
 *
 * @throws Error if ffmpeg cannot be started, produces no output,
 * or exits with a non-zero code
 */
export interface ConvertAudioOptions {
  /** Target AAC bitrate in bits per second; overrides the format default (m4a only). */
  readonly audioBitrate?: number;
  /**
   * Write m4a to a seekable temp file with +faststart instead of a pipe (m4a only).
   * A pipe cannot be seeked, so long fragmented pipe output has a broken moof and decode errors.
   */
  readonly seekableOutput?: boolean;
  /** Directory for the seekable temp file (required with seekableOutput). Keep it off tmpfs. */
  readonly tempDir?: string;
}

export async function convertAudio(
  input: Buffer,
  inputMime: string,
  targetFormat: TtsAudioFormat,
  options: ConvertAudioOptions = {},
): Promise<ConvertedAudio> {
  const spec = OUTPUT_SPECS[targetFormat];

  if (MIME_TO_FORMAT[normalizeMimeType(inputMime)] === targetFormat) {
    return { buffer: input, filename: spec.filename, mimeType: spec.mimeType };
  }

  logger.debug(`[TTS] Converting audio: ${inputMime} -> ${targetFormat}, ${input.length} bytes`);

  const seekable = targetFormat === "m4a" && options.seekableOutput === true;
  if (seekable && options.tempDir === undefined) {
    throw new Error("seekableOutput requires tempDir");
  }
  const outputArgs = targetFormat === "m4a" && (seekable || options.audioBitrate !== undefined)
    ? m4aOutputArgs(options.audioBitrate === undefined ? "128k" : String(options.audioBitrate), seekable)
    : spec.args;
  const buffer = options.tempDir !== undefined && seekable
    ? await runFfmpegToFile(input, outputArgs, options.tempDir)
    : await runFfmpeg(input, outputArgs);
  if (buffer.length === 0) {
    throw new Error("ffmpeg produced no output");
  }

  logger.debug(`[TTS] Converted audio to ${targetFormat}: ${buffer.length} bytes`);

  return { buffer, filename: spec.filename, mimeType: spec.mimeType };
}

function m4aOutputArgs(bitrate: string, seekable: boolean): string[] {
  const movflags = seekable ? "+faststart" : "frag_keyframe+empty_moov";
  return ["-c:a", "aac", "-b:a", bitrate, "-movflags", movflags, "-f", "mp4"];
}

function normalizeMimeType(mimeType: string): string {
  const [baseType = ""] = mimeType.split(";");
  const normalized = baseType.trim().toLowerCase();
  return MIME_ALIASES[normalized] ?? normalized;
}

async function runFfmpegToFile(input: Buffer, outputArgs: string[], tempDir: string): Promise<Buffer> {
  await fs.mkdir(tempDir, { recursive: true });
  const outputPath = path.join(tempDir, `tts-m4a-${randomUUID()}.m4a`);
  try {
    await runFfmpeg(input, outputArgs, outputPath);
    return await fs.readFile(outputPath);
  } finally {
    await fs.rm(outputPath, { force: true });
  }
}

function runFfmpeg(input: Buffer, outputArgs: string[], outputPath = "pipe:1"): Promise<Buffer> {
  const args = [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-i",
    "pipe:0",
    ...outputArgs,
    outputPath,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(config.tts.ffmpegPath, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const finish = (outcome: Error | Buffer): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (outcome instanceof Error) {
        reject(outcome);
      } else {
        resolve(outcome);
      }
    };

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("error", (error) => finish(error));

    // An early ffmpeg exit causes EPIPE on stdin; the close handler reports the real failure.
    child.stdin.on("error", () => undefined);

    child.on("close", (code) => {
      if (settled) {
        return;
      }

      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
        finish(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-STDERR_TAIL_CHARS)}`));
        return;
      }

      finish(Buffer.concat(stdoutChunks));
    });

    child.stdin.end(input);
  });
}
