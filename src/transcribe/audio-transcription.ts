import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "../config.js";
import { getSttSettings } from "../settings/manager.js";
import {
  computeSttTimeoutMs,
  type SttResult,
  type TranscribeAudioOptions,
} from "../stt/client.js";
import {
  extractFullAudioTrack,
  GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES,
  LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES,
} from "./audio-extraction.js";
import { transcribeAudioInChunks } from "./audio-chunk-transcription.js";
import { AUDIO_CHUNK_LIMIT_SECONDS } from "./audio-chunking.js";
import { MAX_MCP_MEDIA_BYTES } from "./mcp-media.js";

const GOOGLE_STT_MAX_BYTES = GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES;
const execFileAsync = promisify(execFile);

export interface AudioTranscriptionDeps {
  readonly transcribeAudio: (audio: Buffer, filename: string, options?: TranscribeAudioOptions) => Promise<SttResult>;
  readonly extractAudio?: (source: string, destination: string) => Promise<void>;
  readonly readAudio?: (path: string) => Promise<Buffer>;
  readonly probeDuration?: (path: string) => Promise<number>;
  readonly extractSegment?: (source: string, destination: string, start: number, duration: number, maxBytes: number) => Promise<void>;
  readonly completedChunks?: Readonly<Record<number, string>>;
  readonly onChunkComplete?: (index: number, text: string, total: number) => Promise<void>;
  readonly onProgress?: (completed: number, total: number) => void;
}

export async function transcribeDownloadedMedia(
  source: string,
  originalFilename: string,
  options: TranscribeAudioOptions,
  deps: AudioTranscriptionDeps,
): Promise<SttResult> {
  const workspace = await mkdtemp(join(tmpdir(), "transcribe-audio-"));
  const audioPath = join(workspace, "audio.ogg");
  try {
    if (isVideoFilename(originalFilename) || (!isAudioFilename(originalFilename) && await hasVideoStream(source))) {
      await (deps.extractAudio ?? ((input, output) => extractFullAudioTrack(
        config.tts.ffmpegPath,
        input,
        output,
        getSttSettings().provider === "google" ? GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES : undefined,
      )))(source, audioPath);
      const audioStat = await stat(audioPath);
      if (!audioStat.isFile() || audioStat.size === 0) throw new Error("Video contains no audio track");
      const durationSeconds = await (deps.probeDuration ?? probeAudioDuration)(audioPath);
      if (durationSeconds > (getSttSettings().provider === "google" ? 600 : AUDIO_CHUNK_LIMIT_SECONDS)) return transcribeAudioInChunks(audioPath, originalFilename, { transcribeAudio: deps.transcribeAudio, readAudio: deps.readAudio, probeDuration: async () => durationSeconds, extractSegment: deps.extractSegment, completedChunks: deps.completedChunks, onChunkComplete: deps.onChunkComplete, onProgress: deps.onProgress });
      const actualOptions: TranscribeAudioOptions = { durationSeconds, timeoutMs: computeSttTimeoutMs(durationSeconds) };
      if (audioStat.size > (getSttSettings().provider === "google" ? GOOGLE_STT_MAX_BYTES : LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES)) {
        throw new Error("Extracted audio exceeds the local STT memory safety limit");
      }
      if (getSttSettings().provider === "google" && durationSeconds > 600) {
        throw new Error("Extracted audio exceeds Google's 600 second limit");
      }
      return await deps.transcribeAudio(
        await (deps.readAudio ?? readFile)(audioPath),
        safeFilename(originalFilename.replace(/\.[^.]+$/, ".ogg")),
        actualOptions,
      );
    }

    let actualOptions = options;
    const sourceStat = await stat(source);
    if (!sourceStat.isFile() || sourceStat.size === 0) throw new Error("Downloaded audio is empty or invalid");
    const sourceDuration = options.durationSeconds !== undefined && sourceStat.size <= GOOGLE_STT_MAX_BYTES
      && sourceStat.size <= MAX_MCP_MEDIA_BYTES
      ? options.durationSeconds
      : await (deps.probeDuration ?? probeAudioDuration)(source);
    if (sourceDuration > AUDIO_CHUNK_LIMIT_SECONDS) return transcribeAudioInChunks(source, originalFilename, { transcribeAudio: deps.transcribeAudio, readAudio: deps.readAudio, probeDuration: deps.probeDuration, extractSegment: deps.extractSegment, completedChunks: deps.completedChunks, onChunkComplete: deps.onChunkComplete, onProgress: deps.onProgress });
    if (sourceStat.size > (getSttSettings().provider === "google" ? GOOGLE_STT_MAX_BYTES : LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES)) {
      throw new Error("Downloaded audio exceeds the local STT memory safety limit");
    }
    if (getSttSettings().provider === "google") {
      const durationSeconds = sourceDuration;
      actualOptions = { durationSeconds, timeoutMs: computeSttTimeoutMs(durationSeconds) };
      if (durationSeconds > 600) throw new Error("Downloaded audio exceeds Google's 600 second limit");
      if ((await stat(source)).size > GOOGLE_STT_MAX_BYTES) {
        throw new Error("Downloaded audio exceeds Google's 14 MiB request limit");
      }
    }
    if ((await stat(source)).size > LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES) {
      throw new Error("Downloaded audio exceeds the local STT memory safety limit");
    }
    return await deps.transcribeAudio(
      await (deps.readAudio ?? readFile)(source),
      safeFilename(originalFilename),
      actualOptions,
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

function ffprobeFor(ffmpegPath: string): string {
  return ffmpegPath.replace(/ffmpeg(?=(\.exe)?$)/, "ffprobe");
}

async function hasVideoStream(path: string): Promise<boolean> {
  const ffprobePath = ffprobeFor(config.tts.ffmpegPath);
  const { stdout } = await execFileAsync(ffprobePath, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "default=noprint_wrappers=1:nokey=1", path], { timeout: 10_000 });
  return stdout.trim().length > 0;
}

async function probeAudioDuration(path: string, ffmpegPath = config.tts.ffmpegPath): Promise<number> {
  const ffprobePath = ffprobeFor(ffmpegPath);
  const { stdout } = await execFileAsync(ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path], { timeout: 10_000 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Unable to determine audio duration");
  return duration;
}

function safeFilename(filename: string): string {
  return basename(filename).replace(/[^\w.-]/g, "_") || "audio.ogg";
}

function isVideoFilename(filename: string): boolean {
  return new Set(["mp4", "mov", "mkv", "avi", "m4v", "3gp", "mpeg", "mpg", "webm"]).has(
    extname(filename).slice(1).toLowerCase(),
  );
}

function isAudioFilename(filename: string): boolean {
  return new Set(["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus", "wma", "amr"]).has(extname(filename).slice(1).toLowerCase());
}
