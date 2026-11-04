import { spawn } from "node:child_process";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";
import { parseWavInfo } from "../tts/wav.js";

const FFMPEG_TIMEOUT_MS = 120_000;
export const MAX_TELEGRAM_AUDIO_BYTES = 50 * 1024 * 1024;
const STDERR_TAIL_CHARS = 500;

export class AudioTooLargeError extends Error {
  constructor() {
    super(`Encoded audio exceeds Telegram ${MAX_TELEGRAM_AUDIO_BYTES} byte limit`);
    this.name = "AudioTooLargeError";
  }
}

export { parseWavInfo, type WavInfo } from "../tts/wav.js";

/**
 * Strips WAV headers and concatenates raw PCM audio chunks with silence in between.
 */
export function concatWavToPcm(wavs: Buffer[], silenceMs = 400): Buffer {
  if (wavs.length === 0) {
    return Buffer.alloc(0);
  }

  const pcmChunks: Buffer[] = [];
  let silenceBuf: Buffer | null = null;

  for (let i = 0; i < wavs.length; i++) {
    const wav = wavs[i];
    const info = parseWavInfo(wav);
    const pcm = wav.subarray(info.dataOffset, info.dataOffset + info.dataLength);

    if (i > 0 && silenceMs > 0) {
      if (!silenceBuf) {
        const bytesPerSample = info.channels * (info.bitsPerSample / 8);
        const sampleCount = Math.round((info.sampleRate * silenceMs) / 1000);
        silenceBuf = Buffer.alloc(sampleCount * bytesPerSample);
      }
      pcmChunks.push(silenceBuf);
    }

    pcmChunks.push(pcm);
  }

  return Buffer.concat(pcmChunks);
}

/**
 * Encodes 16-bit mono PCM into an Opus .ogg container (~24k bitrate) via ffmpeg.
 */
export async function encodePcmToOgg(pcm: Buffer, sampleRate = 24000): Promise<Buffer> {
  const ffmpegBin = config.tts.ffmpegPath || "ffmpeg";
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "s16le",
    "-ar",
    String(sampleRate),
    "-ac",
    "1",
    "-i",
    "pipe:0",
    "-c:a",
    "libopus",
    "-b:a",
    "24k",
    "-application",
    "voip",
    "-f",
    "ogg",
    "pipe:1",
  ];

  logger.debug(
    `[BookAudio] Encoding PCM to Ogg/Opus: bytes=${pcm.length}, rate=${sampleRate}, bin=${ffmpegBin}`,
  );

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrText = "";

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`ffmpeg audio encoding timed out after ${FFMPEG_TIMEOUT_MS}ms`));
    }, FFMPEG_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_TELEGRAM_AUDIO_BYTES) {
        child.kill("SIGKILL");
        clearTimeout(timer);
        reject(new AudioTooLargeError());
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrText = (stderrText + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS);
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE when child closes stdin early
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to start ffmpeg: ${err.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        const result = Buffer.concat(stdoutChunks);
        logger.debug(`[BookAudio] Encoded Opus audio: ${result.length} bytes`);
        resolve(result);
      } else {
        const tail = stderrText.trim();
        reject(
          new Error(
            `ffmpeg exited with code ${code}${tail.length > 0 ? `: ${tail}` : ""}`,
          ),
        );
      }
    });

    child.stdin.end(pcm);
  });
}
