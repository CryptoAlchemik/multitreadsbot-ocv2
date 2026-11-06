# Book Part Integrity and Retry Implementation Plan

## Phase 1: Test-Driven Development (Red)

1. Add tests in `tests/book/chapter-audio.test.ts` (or `tests/book/flow.test.ts`):
   - Test `validateSubChunkWav`: rejects corrupt WAV, wrong sample rate, 0-byte PCM, and truncated audio. Accepts valid WAV matching text.
   - Test `readCachedSubChunk` with text validation: returns `null` and deletes corrupt file.
   - Test `reconcileChapterCache`: finds contiguous valid cached WAVs, handles missing/corrupt middle files, identifies `firstMissingIndex`.
2. Add end-to-end flow tests in `tests/book/flow.test.ts`:
   - Test 1 (Pre-merge rejection): Proves 3/5 parts that exceed 60% chapter duration are rejected if 2 subchunks are missing or corrupt/truncated.
   - Test 2 (Upfront reconciliation & status silence): Proves Retry with valid `sub0..sub2` on disk and missing/corrupt `sub3`, `sub4` starts synthesis directly at `sub3` (part 4/5), makes 0 TTS calls for `0..2`, does not emit status updates for `1..3`, and synthesizes `3..4`.
   - Test 3 (Legacy intermediate healing): Proves legacy in-flight chapter with `sendIntermediateParts === undefined` and `sentParts = 3` sends parts 4 and 5 on Retry before merging all 5.

## Phase 2: Implementation (Green)

1. Update `src/book/chapter-audio.ts`:
   - Implement `validateSubChunkWav(wav: Buffer, text: string): WavInfo`.
   - Update `readCachedSubChunk(filePath: string, text: string): Promise<Buffer | null>`.
   - Implement `reconcileChapterCache(bookDir: string, chapterIndex: number, subChunks: readonly string[]): Promise<ReconciledChapterCache>`.
2. Update `src/book/chapter-delivery.ts`:
   - In `resolveProgress`: heal `book.sendIntermediateParts` if `undefined` and `existing.sentParts > 0`.
   - Reconcile cached subchunks upfront using `reconcileChapterCache`.
   - Clamp `progress.sentParts = Math.min(progress.sentParts, cachedWavs.length)`.
   - Send unsent cached parts if intermediate sending is active.
   - Loop synthesis from `firstMissingIndex` to `subChunks.length - 1`, updating status starting from `firstMissingIndex + 1`.
   - Before `concatWavToPcm`, assert `wavs.length === subChunks.length` and validate all elements.
3. Keep touched files <= 250 pure LOC and strict TypeScript (no `any`, no `!`, no `@ts-ignore`).

## Phase 3: Verification & Quality Gates

1. Run unit & flow tests.
2. Run `npm run build`.
3. Run `npm run lint`.
4. Run full `npm test`.
5. Run pure LOC check and `git diff --check`.
6. Commit conventional commit on branch `fix/book-part-integrity-retry`.
