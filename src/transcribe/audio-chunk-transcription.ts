import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "../config.js";
import { getSttSettings } from "../settings/manager.js";
import { computeSttTimeoutMs, type SttResult, type TranscribeAudioOptions } from "../stt/client.js";
import { AUDIO_CHUNK_LIMIT_SECONDS, AUDIO_CHUNK_OVERLAP_SECONDS, createAudioChunkPlan } from "./audio-chunking.js";
import { GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES, LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES } from "./audio-extraction.js";

const execFileAsync = promisify(execFile);
const MAX_BOUNDARY_TOKENS = 32;

export type AudioChunkPipelineDeps = {
  readonly transcribeAudio: (audio: Buffer, filename: string, options?: TranscribeAudioOptions) => Promise<SttResult>;
  readonly readAudio?: (path: string) => Promise<Buffer>;
  readonly extractSegment?: (source: string, destination: string, start: number, duration: number, maxBytes: number) => Promise<void>;
  readonly probeDuration?: (source: string) => Promise<number>;
};

export async function transcribeAudioInChunks(source: string, filename: string, deps: AudioChunkPipelineDeps): Promise<SttResult> {
  const settings = getSttSettings();
  const isGoogle = settings.provider === "google";
  const maxBytes = isGoogle ? GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES : LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES;
  const duration = await (deps.probeDuration ?? probeDuration)(source);
  const providerMaximumDuration = isGoogle ? Math.min(600, AUDIO_CHUNK_LIMIT_SECONDS) : AUDIO_CHUNK_LIMIT_SECONDS;
  const chunks = isGoogle && duration > providerMaximumDuration
    ? createAudioChunkPlanWithLimit(duration, providerMaximumDuration)
    : createAudioChunkPlan(duration);
  const workspace = await mkdtemp(join(tmpdir(), "transcribe-chunks-"));
  await chmod(workspace, 0o700);
  const transcripts: string[] = [];
  try {
    for (const chunk of chunks) {
      const path = join(workspace, `chunk-${chunk.index}.ogg`);
      try {
        await (deps.extractSegment ?? extractSegment)(source, path, chunk.startSeconds, chunk.durationSeconds, maxBytes);
        const audioStat = await stat(path);
        if (!audioStat.isFile() || audioStat.size === 0 || audioStat.size > maxBytes) throw new Error("Audio chunk exceeds provider size limit");
        if (isGoogle && chunk.durationSeconds > 600) throw new Error("Audio chunk exceeds Google duration limit");
        const result = await deps.transcribeAudio(await (deps.readAudio ?? readFile)(path), safeFilename(filename), {
          durationSeconds: chunk.durationSeconds,
          timeoutMs: computeSttTimeoutMs(chunk.durationSeconds),
        });
        transcripts.push(result.text.trim());
      } finally {
        await rm(path, { force: true });
      }
    }
    return { text: mergeAudioChunkTranscripts(transcripts) };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

function createAudioChunkPlanWithLimit(duration: number, maximumDuration: number) {
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError("Audio duration must be a finite positive number");
  const chunks = [];
  let startSeconds = 0;
  while (startSeconds < duration) {
    if (chunks.length >= 10_000) throw new RangeError("Audio duration requires too many chunks");
    const endSeconds = Math.min(startSeconds + maximumDuration, duration);
    chunks.push({ index: chunks.length, startSeconds, endSeconds, durationSeconds: endSeconds - startSeconds });
    if (endSeconds === duration) break;
    startSeconds = endSeconds - AUDIO_CHUNK_OVERLAP_SECONDS;
  }
  return chunks;
}

export function mergeAudioChunkTranscripts(transcripts: readonly string[]): string {
  return transcripts.reduce((merged, next, index) => {
    if (index === 0) return next;
    const previousTokens = merged.split(/\s+/);
    const nextTokens = next.split(/\s+/);
    const overlapLimit = Math.min(MAX_BOUNDARY_TOKENS, previousTokens.length, nextTokens.length);
    for (let length = overlapLimit; length >= 2; length -= 1) {
      const previous = previousTokens.slice(-length).map(normalizeToken);
      const beginning = nextTokens.slice(0, length).map(normalizeToken);
      if (previous.every((token, tokenIndex) => token === beginning[tokenIndex])) {
        if (length < Math.floor(AUDIO_CHUNK_OVERLAP_SECONDS / 2)) continue;
        return `${merged} ${nextTokens.slice(length).join(" ")}`.trim();
      }
    }
    return `${merged} ${next}`.trim();
  }, "");
}

async function probeDuration(source: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", source], { timeout: 10_000 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Unable to determine audio duration");
  return duration;
}

async function extractSegment(source: string, destination: string, start: number, duration: number, maxBytes: number): Promise<void> {
  await execFileAsync(config.tts.ffmpegPath, ["-nostdin", "-y", "-ss", String(start), "-i", source, "-t", String(duration), "-vn", "-c:a", "libopus", "-fs", String(maxBytes), "-f", "ogg", destination], { timeout: 5 * 60_000 });
  const output = await stat(destination);
  if (output.size >= maxBytes) {
    await rm(destination, { force: true });
    throw new Error("Audio chunk reached provider size limit and may be truncated");
  }
}

function normalizeToken(token: string): string {
  return token.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, "");
}

function safeFilename(filename: string): string {
  return `${basename(filename, extname(filename))}.ogg`.replace(/[^\w.-]/g, "_") || "audio.ogg";
}
