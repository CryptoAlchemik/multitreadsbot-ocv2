export const AUDIO_CHUNK_LIMIT_SECONDS = 570;
export const AUDIO_CHUNK_OVERLAP_SECONDS = 5;
const MAXIMUM_OVERLAPPING_CHUNKS = 10_000;

export type AudioChunk = {
  readonly index: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly durationSeconds: number;
};

/** Plans ordered source intervals; successive chunks share up to five seconds. */
export function createAudioChunkPlan(durationSeconds: number): readonly AudioChunk[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new RangeError("Audio duration must be a finite positive number");
  }

  const chunks: AudioChunk[] = [];
  let startSeconds = 0;
  while (startSeconds < durationSeconds) {
    if (chunks.length >= MAXIMUM_OVERLAPPING_CHUNKS) {
      throw new RangeError("Audio duration requires too many chunks");
    }
    const endSeconds = Math.min(startSeconds + AUDIO_CHUNK_LIMIT_SECONDS, durationSeconds);
    chunks.push({
      index: chunks.length,
      startSeconds,
      endSeconds,
      durationSeconds: endSeconds - startSeconds,
    });
    if (endSeconds === durationSeconds) break;
    startSeconds = endSeconds - AUDIO_CHUNK_OVERLAP_SECONDS;
  }
  return chunks;
}
