import { parseWavInfo, pcmToWav } from "./wav.js";

/** Finish reasons that mean the model stopped before finishing the speech. */
const TRUNCATION_FINISH_REASONS = new Set(["MAX_TOKENS", "LENGTH"]);

export class TtsTruncatedError extends Error {
  constructor(readonly finishReason: string) {
    super(`Gemini TTS response was truncated (finishReason=${finishReason})`);
    this.name = "TtsTruncatedError";
  }
}

export class TtsInvalidAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TtsInvalidAudioError";
  }
}

export interface InlineAudio {
  mimeType: string;
  data: Buffer;
}

/**
 * Throws TtsTruncatedError when the provider reports a truncating finish reason.
 * Other non-STOP reasons are not treated as truncation here: the audio is still
 * validated by duration in the book synthesis layer.
 */
export function assertNotTruncated(finishReason: string | undefined): void {
  if (finishReason && TRUNCATION_FINISH_REASONS.has(finishReason.toUpperCase())) {
    throw new TtsTruncatedError(finishReason);
  }
}

/**
 * Decodes every inline audio part and joins them in order. Gemini can return several
 * parts for one request; taking only the first would drop audio.
 * Each part is decoded on its own, because base64 strings cannot be joined safely.
 * Raw PCM parts are concatenated. WAV parts each carry a header, so only their PCM
 * is joined and wrapped once; mixed or mismatched WAV parts are rejected.
 */
export function collectInlineAudio(
  parts: Array<{ mimeType?: string; data?: string }>,
  defaultMimeType: string,
): InlineAudio | null {
  const audible = parts.filter((part) => typeof part.data === "string" && part.data.length > 0);
  if (audible.length === 0) return null;
  const mimeType = audible[0].mimeType || defaultMimeType;
  const buffers = audible.map((part) => Buffer.from(part.data ?? "", "base64"));
  const wavCount = buffers.filter(isWavBuffer).length;

  if (wavCount === 0) return { mimeType, data: Buffer.concat(buffers) };
  if (wavCount !== buffers.length) {
    throw new TtsInvalidAudioError("Gemini TTS returned a mix of WAV and raw audio parts");
  }
  if (buffers.length === 1) return { mimeType, data: buffers[0] };
  return { mimeType, data: joinWavParts(buffers) };
}

function isWavBuffer(data: Buffer): boolean {
  return (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

/** Joins WAV parts that share one format into a single WAV at their common sample rate. */
function joinWavParts(wavs: Buffer[]): Buffer {
  const infos = wavs.map((wav) => parseWavInfo(wav));
  const first = infos[0];
  for (const info of infos) {
    if (info.sampleRate !== first.sampleRate) {
      throw new TtsInvalidAudioError(
        `Gemini TTS WAV parts have mismatched sample rates: ${first.sampleRate} and ${info.sampleRate}`,
      );
    }
    if (info.channels !== 1 || info.bitsPerSample !== 16) {
      throw new TtsInvalidAudioError(
        `Gemini TTS WAV part is not 16-bit mono: ch=${info.channels}, bits=${info.bitsPerSample}`,
      );
    }
  }
  const pcmParts = wavs.map((wav, i) =>
    wav.subarray(infos[i].dataOffset, infos[i].dataOffset + infos[i].dataLength),
  );
  return pcmToWav(Buffer.concat(pcmParts), first.sampleRate);
}
