import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { SttServiceError } from "../stt/service-error.js";
import { t } from "../i18n/index.js";
import { sttUserMessage } from "../stt/service-user-message.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "../config.js";
import { getSttSettings } from "../settings/manager.js";
import { computeSttTimeoutMs, type SttResult, type TranscribeAudioOptions } from "../stt/client.js";
import { AUDIO_CHUNK_LIMIT_SECONDS, AUDIO_CHUNK_OVERLAP_SECONDS, createAudioChunkPlan } from "./audio-chunking.js";
import { GOOGLE_STT_MAX_EXTRACTED_AUDIO_BYTES, LOCAL_STT_MAX_EXTRACTED_AUDIO_BYTES } from "./audio-extraction.js";

const execFileAsync = promisify(execFile);
// L-81: three total attempts is bounded while covering transient transport and 5xx failures.
const MAX_CHUNK_ATTEMPTS = 3;
// L-82: short fixed delay avoids immediate retry storms without materially extending one job.
const CHUNK_RETRY_BACKOFF_MS = 1_000;

export type AudioChunkPipelineDeps = {
  readonly transcribeAudio: (audio: Buffer, filename: string, options?: TranscribeAudioOptions) => Promise<SttResult>;
  readonly readAudio?: (path: string) => Promise<Buffer>;
  readonly extractSegment?: (source: string, destination: string, start: number, duration: number, maxBytes: number) => Promise<void>;
  readonly probeDuration?: (source: string) => Promise<number>;
  readonly completedChunks?: Readonly<Record<number, string>>;
  readonly onChunkComplete?: (index: number, text: string, total: number) => Promise<void>;
  readonly onProgress?: (completed: number, total: number) => void;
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
      const cached = deps.completedChunks?.[chunk.index];
      if (cached !== undefined) {
        transcripts.push(cached);
        deps.onProgress?.(transcripts.length, chunks.length);
        continue;
      }
      const path = join(workspace, `chunk-${chunk.index}.ogg`);
      try {
        await (deps.extractSegment ?? extractSegment)(source, path, chunk.startSeconds, chunk.durationSeconds, maxBytes);
        const audioStat = await stat(path);
        if (!audioStat.isFile() || audioStat.size === 0 || audioStat.size > maxBytes) throw new Error("Audio chunk exceeds provider size limit; refusing potentially truncated audio");
        if (isGoogle && chunk.durationSeconds > 600) throw new Error("Audio chunk exceeds Google duration limit");
        const audio = await (deps.readAudio ?? readFile)(path);
        let result: SttResult | undefined;
        let failure: unknown;
        for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt += 1) {
          try {
            result = await deps.transcribeAudio(audio, safeFilename(filename), {
              durationSeconds: chunk.durationSeconds,
              timeoutMs: computeSttTimeoutMs(chunk.durationSeconds),
            });
            break;
          } catch (error) {
            const retryable = error instanceof SttServiceError
              ? error.kind === "timeout" || error.kind === "unreachable" || error.kind === "rateLimited" || error.kind === "serverError"
              : error instanceof TypeError;
            if (!retryable || attempt === MAX_CHUNK_ATTEMPTS) {
              failure = error;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, CHUNK_RETRY_BACKOFF_MS));
          }
        }
        if (failure !== undefined) {
          if (transcripts.length === 0) throw failure;
          const reason = sttUserMessage(failure) ?? t("stt.local.failed");
          const marker = t("transcribe.chunk_failed", { chunk: chunk.index + 1, total: chunks.length, reason });
          transcripts.push(marker);
          deps.onProgress?.(transcripts.length, chunks.length);
          continue;
        }
        if (!result) throw new Error("Chunk transcription ended without a result");
        const text = result.text.trim();
        transcripts.push(text);
        await deps.onChunkComplete?.(chunk.index, text, chunks.length);
        deps.onProgress?.(transcripts.length, chunks.length);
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
    const left = merged.trimEnd();
    const right = next.trimStart();
    const leftWords = left.match(/\S+/gu) ?? [];
    const rightWords = [...right.matchAll(/\S+/gu)];
    // Restrict matches to a small trailing boundary window; never search earlier text.
    const leftBoundaryWords = leftWords.slice(-20);
    let overlapWords = 0;
    for (let count = 2; count <= Math.min(leftBoundaryWords.length, rightWords.length, 20); count += 1) {
      const suffix = leftBoundaryWords.slice(-count).join(" ");
      const prefix = rightWords.slice(0, count).map(([word]) => word).join(" ");
      if (normalizeOverlap(suffix) === normalizeOverlap(prefix)) overlapWords = count;
    }
    if (overlapWords === 0) return `${left} ${right}`.trim();
    const removeThrough = rightWords[overlapWords - 1];
    if (removeThrough === undefined) return `${left} ${right}`.trim();
    const remainder = right.slice((removeThrough.index ?? 0) + removeThrough[0].length).trimStart();
    return remainder ? `${left} ${remainder}` : left;
  }, "");
}

function normalizeOverlap(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, " ").trim();
}

async function probeDuration(source: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", source], { timeout: 10_000 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Unable to determine audio duration");
  return duration;
}

async function extractSegment(source: string, destination: string, start: number, duration: number, maxBytes: number): Promise<void> {
  await execFileAsync(config.tts.ffmpegPath, ["-nostdin", "-y", "-ss", String(start), "-i", source, "-t", String(duration), "-vn", "-c:a", "libopus", "-f", "ogg", destination], { timeout: 5 * 60_000 });
  const output = await stat(destination);
  if (output.size > maxBytes) {
    await rm(destination, { force: true });
    throw new Error("Audio chunk reached provider size limit and may be truncated");
  }
}

function safeFilename(filename: string): string {
  return `${basename(filename, extname(filename))}.ogg`.replace(/[^\w.-]/g, "_") || "audio.ogg";
}
