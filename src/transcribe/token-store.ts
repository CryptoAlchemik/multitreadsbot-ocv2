import { randomBytes } from "node:crypto";

const MAX_TRANSCRIPTS = 200;

interface StoredTranscript {
  text: string;
  filename: string;
}

const transcripts = new Map<string, StoredTranscript>();

/** Stores a transcript and returns a short random token for callback data. */
export function saveTranscript(text: string, filename = "transcript"): string {
  while (transcripts.size >= MAX_TRANSCRIPTS) {
    const oldestToken = transcripts.keys().next().value;
    if (oldestToken === undefined) {
      break;
    }
    transcripts.delete(oldestToken);
  }

  const token = randomBytes(8).toString("hex");
  transcripts.set(token, { text, filename });
  return token;
}

/** Returns the transcript text, or null if it is unknown or was evicted by the cap. */
export function getTranscript(token: string): string | null {
  return transcripts.get(token)?.text ?? null;
}

export function getTranscriptFilename(token: string): string | null {
  return transcripts.get(token)?.filename ?? null;
}

export function __resetTranscriptStoreForTests(): void {
  transcripts.clear();
}
