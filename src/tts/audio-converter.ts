import { spawn } from "node:child_process";
import { config, type TtsAudioFormat } from "../config.js";
import { logger } from "../utils/logger.js";

const FFMPEG_TIMEOUT_MS = 60_000;
const STDERR_TAIL_CHARS = 500;
const MAX_STDOUT_BYTES = 50 * 1024 * 1024;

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
 * @throws Error if ffmpeg cannot be started, times out, exceeds the output size cap,
 * or exits with a non-zero code
 */
export interface ConvertAudioOptions {
  /** Target AAC bitrate in bits per second; overrides the format default (m4a only). */
  readonly audioBitrate?: number;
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

  const bitrateArgs = options.audioBitrate !== undefined && targetFormat === "m4a"
    ? ["-c:a", "aac", "-b:a", String(options.audioBitrate), "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"]
    : spec.args;
  const buffer = await runFfmpeg(input, bitrateArgs);

  logger.debug(`[TTS] Converted audio to ${targetFormat}: ${buffer.length} bytes`);

  return { buffer, filename: spec.filename, mimeType: spec.mimeType };
}

function normalizeMimeType(mimeType: string): string {
  const [baseType = ""] = mimeType.split(";");
  const normalized = baseType.trim().toLowerCase();
  return MIME_ALIASES[normalized] ?? normalized;
}

function runFfmpeg(input: Buffer, outputArgs: string[]): Promise<Buffer> {
  const args = [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-i",
    "pipe:0",
    ...outputArgs,
    "pipe:1",
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(config.tts.ffmpegPath, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let settled = false;

    const finish = (outcome: Error | Buffer): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (outcome instanceof Error) {
        reject(outcome);
      } else {
        resolve(outcome);
      }
    };

    const killChild = (): void => {
      try {
        child.kill("SIGKILL");
      } catch (error) {
        logger.debug("[TTS] Failed to kill ffmpeg process", error);
      }
    };

    const timer = setTimeout(() => {
      killChild();
      finish(new Error(`ffmpeg timed out after ${FFMPEG_TIMEOUT_MS}ms`));
    }, FFMPEG_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) {
        return;
      }
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        killChild();
        finish(new Error(`ffmpeg output exceeded ${MAX_STDOUT_BYTES} bytes`));
        return;
      }
      stdoutChunks.push(chunk);
    });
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

      const output = Buffer.concat(stdoutChunks);
      finish(output.length === 0 ? new Error("ffmpeg produced no output") : output);
    });

    child.stdin.end(input);
  });
}
