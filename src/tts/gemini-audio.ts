/** Finish reasons that mean the model stopped before finishing the speech. */
const TRUNCATION_FINISH_REASONS = new Set(["MAX_TOKENS", "LENGTH"]);

export class TtsTruncatedError extends Error {
  constructor(readonly finishReason: string) {
    super(`Gemini TTS response was truncated (finishReason=${finishReason})`);
    this.name = "TtsTruncatedError";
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
 * Decodes every inline audio part and concatenates the bytes in order. Gemini can
 * return several parts for one request; taking only the first would drop audio.
 * Each part is decoded on its own, because base64 strings cannot be joined safely.
 */
export function collectInlineAudio(
  parts: Array<{ mimeType?: string; data?: string }>,
  defaultMimeType: string,
): InlineAudio | null {
  const audible = parts.filter((part) => typeof part.data === "string" && part.data.length > 0);
  if (audible.length === 0) return null;
  return {
    mimeType: audible[0].mimeType || defaultMimeType,
    data: Buffer.concat(audible.map((part) => Buffer.from(part.data ?? "", "base64"))),
  };
}
