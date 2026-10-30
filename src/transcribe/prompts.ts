export const TRANSCRIPT_FIX_PROMPT = [
  "You clean up a raw speech-to-text transcript.",
  "Fix punctuation, capitalization and obvious speech recognition errors.",
  "Split the text into paragraphs where the topic changes.",
  "Do not add, remove, shorten or summarize any content.",
  "Answer in the same language as the transcript.",
  "Output only the cleaned transcript text, with no preface or commentary.",
].join("\n");

export const TRANSCRIPT_SUMMARY_PROMPT = [
  "Summarize the following speech-to-text transcript.",
  "Write a concise structured summary: a short overview, then the key points as a bullet list.",
  "If the transcript contains action items, add an 'Action items' section.",
  "Answer in the same language as the transcript.",
  "Output only the summary.",
].join("\n");

export function buildTranscriptPrompt(instruction: string, transcript: string): string {
  return `${instruction}\n\n<transcript>\n${transcript}\n</transcript>`;
}
