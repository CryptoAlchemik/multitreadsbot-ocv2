# Book Part Integrity and Retry Reconciliation Design Spec

## Context & Problem Statement

In the audiobook generation pipeline, chapters are split into subchunks (typically 4-5k characters).
During generation for Topic 8166 (book `6ce1b1a6`, chapter 4, 5 subchunks):
1. Subchunks 0..2 were synthesized and sent to Telegram before hitting rate limits.
2. Commit `9e2590a` introduced `book.sendIntermediateParts` (which was `undefined` on older in-flight books).
3. On Retry, subchunks 3 and 4 were synthesized and merged into the final full chapter audio, but parts 4 and 5 were never sent to the chat because `sendIntermediateParts` defaulted to falsy.
4. Pre-merge integrity gap: `assertChapterDuration` checked only overall chapter duration against `0.6` ratio (`CHAPTER_SANITY_RATIO`). 3 of 5 parts (~760s > 569s min) satisfied this check even if 2 parts were missing.
5. In addition, `deliverChapter` did not verify that all subchunks were present and valid prior to `concatWavToPcm`.
6. Retry execution gap: clicking Retry started a loop from `i = 0`, reading cached files and repeatedly editing Telegram status messages for already completed parts instead of reconciling disk state upfront and beginning synthesis at the first missing/invalid subchunk.

## Goals

1. **Per-Subchunk & Pre-Merge Integrity Validation**:
   - Every subchunk WAV must be validated against its text (WAV format: 24kHz mono 16-bit, non-empty PCM data, and duration sanity).
   - Before `concatWavToPcm`, ensure `wavs.length === subChunks.length` and every subchunk is valid. Never merge partial subchunks.
2. **Upfront Filesystem Reconciliation**:
   - Reconcile `ch{chapterIndex}-sub{i}.wav` on disk upfront.
   - Detect contiguous valid subchunks `0..firstMissingIndex - 1` and `firstMissingIndex`.
   - Remove/ignore any corrupt partial WAV.
   - Start synthesis directly at `firstMissingIndex`, performing 0 TTS calls and emitting 0 status updates for already completed subchunks.
   - If all subchunks are valid on disk, perform 0 TTS calls, send any unsent intermediate parts, and merge/deliver the full chapter.
3. **Intermediate Part Continuity for In-Flight Books**:
   - If `book.sendIntermediateParts === undefined` and `progress.sentParts > 0`, heal `book.sendIntermediateParts = true`.
   - Reconcile and clamp `progress.sentParts` so it never exceeds the count of valid contiguous cached parts.
   - Deliver any unsent parts prior to full-chapter delivery.

## Key Types & Interfaces

```typescript
export interface SubChunkValidationResult {
  readonly valid: boolean;
  readonly wav?: Buffer;
  readonly error?: string;
}

export interface ReconciledChapterCache {
  readonly cachedWavs: readonly Buffer[];
  readonly firstMissingIndex: number;
}
```

## Functions & Boundaries

1. `src/book/chapter-audio.ts`:
   - `validateSubChunkWav(wav: Buffer, text: string): WavInfo`: Validates format (24kHz, 1ch, 16bit, non-empty PCM) and duration sanity against text using `checkAudioDuration`.
   - `readCachedSubChunk(filePath: string, text: string): Promise<Buffer | null>`: Reads and validates against text. Deletes corrupt/invalid files and returns `null`.
   - `reconcileChapterCache(bookDir: string, chapterIndex: number, subChunks: readonly string[]): Promise<ReconciledChapterCache>`: Scans subchunks `0..N-1`, collecting contiguous valid WAVs and identifying `firstMissingIndex`.
2. `src/book/chapter-delivery.ts`:
   - `deliverChapter(api, book, chapterIndex, text, signal)`:
     - Splits text into subchunks.
     - Resolves progress and heals `book.sendIntermediateParts` if `undefined` but `progress.sentParts > 0`.
     - Reconciles disk cache using `reconcileChapterCache`.
     - Clamps `progress.sentParts = Math.min(progress.sentParts, cachedWavs.length)`.
     - Flushes unsent intermediate parts for cached subchunks if intermediate parts are enabled.
     - Synthesizes from `firstMissingIndex` to `subChunks.length - 1`, emitting status updates only for `i >= firstMissingIndex`.
     - Verifies `wavs.length === subChunks.length` and validates each subchunk before `concatWavToPcm`.
     - Discards audio directory only upon successful chapter delivery or unrecoverable error.

## Error Handling

- Missing or corrupt subchunk files are deleted during reconciliation and re-synthesized.
- If pre-merge validation fails (`wavs.length !== subChunks.length`), throws `BookSynthesisError(..., "INVALID_AUDIO")`.
- Rate limit errors (429) bubble up without discarding valid cached subchunks, so the next Retry resumes exactly where it stopped.
