import { randomBytes } from "node:crypto";

const MAX_TRANSCRIPTS = 200;
const TRANSCRIPT_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredTranscript {
  text: string;
  filename: string;
  createdAt: number;
}

const transcripts = new Map<string, StoredTranscript>();

function pruneExpired(now: number): void {
  for (const [token, transcript] of transcripts) {
    if (now - transcript.createdAt > TRANSCRIPT_TTL_MS) {
      transcripts.delete(token);
    }
  }
}

/** Stores a transcript and returns a short random token for callback data. */
export function saveTranscript(text: string, filename = "transcript"): string {
  const now = Date.now();
  pruneExpired(now);

  while (transcripts.size >= MAX_TRANSCRIPTS) {
    const oldestToken = transcripts.keys().next().value;
    if (oldestToken === undefined) {
      break;
    }
    transcripts.delete(oldestToken);
  }

  const token = randomBytes(8).toString("hex");
  transcripts.set(token, { text, filename, createdAt: now });
  return token;
}

/** Returns the transcript text, or null if it is unknown or expired. */
export function getTranscript(token: string): string | null {
  const transcript = transcripts.get(token);
  if (!transcript) {
    return null;
  }

  if (Date.now() - transcript.createdAt > TRANSCRIPT_TTL_MS) {
    transcripts.delete(token);
    return null;
  }

  return transcript.text;
}

export function getTranscriptFilename(token: string): string | null {
  const transcript = transcripts.get(token);
  return transcript && Date.now() - transcript.createdAt <= TRANSCRIPT_TTL_MS
    ? transcript.filename
    : null;
}

export function __resetTranscriptStoreForTests(): void {
  transcripts.clear();
}
