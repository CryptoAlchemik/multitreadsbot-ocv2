# Book Translation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add optional Russian book translation narration and independent post-voicing translated audio with durable, safe resume behavior.

**Architecture:** Extend persisted book state with translation configuration and chapter-specific progress that is independent of original synthesis/audio state. Add a translator adapter using the repository's supported model API, then route translated text through the existing chunk/TTS and Telegram delivery boundaries without altering original text/audio. Reuse current menus, callbacks, album batching, progress persistence, and i18n conventions.

**Tech Stack:** TypeScript, Node.js, Vitest, grammY, current OpenCode/model client and Gemini TTS adapters, JSON book progress store, existing i18n dictionaries.

## Global Constraints

- Translation target is Russian (`ru`) only; translation during narration defaults off.
- Translation model selection is distinct from Gemini TTS model/voice selection.
- Translation failures never synthesize source text as fallback.
- Persisted books missing translation fields load with translation disabled and no translated chapter records.
- Original source text, chapter audio, and original album/checkpoint state stay independent and unchanged by translation.
- Keep translated progress/checkpoints independent; uncertain Telegram send outcomes require explicit confirmation before retry.
- Original and translated albums are separate; groups contain at most 10 audio items and a single item uses `sendAudio`.
- All user-facing text uses i18n for every locale currently supported by the book interface.
- Preserve authorized pre-existing audio-merge WIP in this worktree. Do not change topic IDs, send/download Telegram media, deploy, restart, push, or guess live topic context.

---

## File Map

- `src/book/types.ts`: translation model/config/chapter record types and optional persisted `BookState` fields.
- `src/book/progress.ts`: backward-compatible book state load/save and any translation-safe progress persistence helpers.
- `src/book/translation.ts` (new): model-backed Russian translation adapter and deterministic cache identity helpers.
- `src/book/translation-pipeline.ts` (new): translate source chunks, validate translated synthesis duration, and maintain per-chapter translation checkpoints.
- `src/book/menu.ts` and `src/book/callbacks.ts`: initial default-off toggle, dedicated translator-model selector, per-chapter and remaining-chapters actions, authorization/thread guards.
- `src/book/flow.ts` and `src/book/synthesize.ts`: translated chunk boundary before TTS; preserve existing source path when disabled.
- `src/book/chapter-send.ts`, `src/book/chapter-delivery.ts`, `src/book/final-album.ts`, and `src/book/telegram-audio-merge.ts`: distinct translated delivery and album grouping/checkpoint behavior as needed; original audio path remains unchanged.
- `src/i18n/{de,en,es,fr,ru,zh}.ts`: localized controls, state, prompts, and translated-audio labels.
- `tests/book/*translation*.test.ts` (new) and relevant existing book tests: unit/integration-level coverage of translation, persistence, model routing, cache, duration, delivery, and authorization.
- `docs/superpowers/plans/2026-11-25-book-translation-implementation.md`: this implementation checklist.

## Task 1: Verify audio recovery baseline and capture current seam

**Files:**
- Inspect: `src/book/telegram-audio-merge.ts`, `src/book/progress.ts`
- Test: `tests/book/telegram-audio-merge.test.ts`, `tests/book/progress.test.ts`, `tests/book/callbacks.test.ts`

- [x] Run the focused audio-recovery tests on this exact worktree/branch before translation edits; confirm currently green. If a failure reproduces, use a regression test first, fix only its cause, and rerun focused tests before proceeding. Full serial suite passed (2,189 tests).
- [x] Inspect current API/model interfaces and identify the supported one-shot text-generation call, typed errors, model identity format, and chunk synthesis/duration validation call sites. Reuse `runOneShotPrompt`, `getStoredModel`, and `applySessionSelection`; all are supported in the existing OpenCode V2 integration.
- [ ] Preserve the inherited audio WIP unchanged except for narrowly necessary reviewer-blocking regression fixes.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/telegram-audio-merge.test.ts tests/book/progress.test.ts tests/book/callbacks.test.ts`

Expected: audio recovery, persistence, and callback tests pass on the feature worktree.

## Task 2: Define persisted translation state and compatibility

**Files:**
- Modify: `src/book/types.ts`, `src/book/progress.ts`
- Test: `tests/book/progress.test.ts`, `tests/book/translation-state.test.ts` (new)

- [ ] Add failing tests for old persisted books defaulting translation to off and for round-tripping the selected translator model and separate translated chapter progress.
- [ ] Define explicit readonly types for target language (`ru`), translator model identity, per-chapter translation text/audio/state, source/model/language identity, and delivery uncertainty; initialize optional fields only where needed to retain legacy compatibility.
- [ ] Implement the smallest compatible state load/save changes without coupling translated progress to `chapterProgress`, `telegramChapterAudio*`, or `finalAlbum*`.
- [ ] Run the focused persistence tests and existing progress tests; verify old records remain readable and original progress is not overwritten.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/progress.test.ts tests/book/translation-state.test.ts`

Expected: legacy defaults and translated state persistence pass.

## Task 3: Implement and test translation adapter/cache identity

**Files:**
- Create: `src/book/translation.ts`
- Modify: existing one-shot/model client adapter only if a supported shared call requires a small extension
- Test: `tests/book/translation.test.ts` (new)

- [ ] Write tests proving Russian translation calls the selected translator model and that identity changes with source text, target language, or translator model.
- [ ] Run the tests and confirm they fail for missing translation functionality.
- [ ] Implement the adapter through the confirmed repository-supported model API, with typed input/output and no fallback to source text.
- [ ] Include effective translation output and relevant TTS configuration in synthesis-cache identity; do not reuse cached source-only chunks for translated synthesis.
- [ ] Test translator errors, cache identity changes, and returned translated text.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/translation.test.ts`

Expected: selected model and all required identity dimensions are observable in tests.

## Task 4: Add default-off setting and separate translator model UI

**Files:**
- Modify: `src/book/types.ts`, `src/book/menu.ts`, `src/book/callbacks.ts`, `src/i18n/{de,en,es,fr,ru,zh}.ts`
- Test: `tests/book/menu.test.ts`, `tests/book/callbacks.test.ts`

- [ ] Add failing tests for default-off setting, toggle persistence, translator model selection distinct from Gemini TTS, and stale/unauthorized callback rejection.
- [ ] Add the start-menu toggle and a dedicated translator-model chooser using the existing model-picker conventions; do not overload TTS model/voice controls.
- [ ] Persist the chosen translator model and setting per book; localized labels/statuses must be present in all six dictionaries.
- [ ] Verify callback ownership, callback message/book association, chat, and thread context before mutations or media actions, matching existing book guards.
- [ ] Run menu and callback tests and inspect that no user-facing strings are embedded in handlers.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/menu.test.ts tests/book/callbacks.test.ts`

Expected: setting defaults off, persists per book, and translator selection cannot change the Gemini TTS model.

## Task 5: Translate in-flight chunks before TTS

**Files:**
- Modify: `src/book/flow.ts`, `src/book/synthesize.ts`, `src/book/types.ts`
- Create or modify: `src/book/translation-pipeline.ts`
- Test: `tests/book/translation-pipeline.test.ts` (new), relevant flow/synthesis tests

- [ ] Write failing tests proving every post-split source chunk is translated before synthesis, translated Russian text is the only TTS input, and translation failure never synthesizes source text.
- [ ] Run the tests and verify the failure is due to missing routing behavior.
- [ ] Implement chunk-boundary translation with independent translation checkpoint and cache identity; preserve the exact existing source-language branch when translation is disabled.
- [ ] Pass the actual synthesized text (Russian when enabled, source otherwise) to duration validation.
- [ ] Run focused translation-pipeline, synthesis, and flow tests, including changed-duration-input and interrupted-resume cases.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/translation-pipeline.test.ts tests/book/synthesize.test.ts tests/book/flow.test.ts`

Expected: source-mode behavior is unchanged; Russian mode translates each subchunk and stops safely on translation failure.

## Task 6: Translate voiced chapters and remaining chapters

**Files:**
- Modify: `src/book/callbacks.ts`, `src/book/chapter-send.ts`, `src/book/chapter-delivery.ts`, `src/book/translation-pipeline.ts`, `src/book/progress.ts`
- Test: `tests/book/translation-callbacks.test.ts` (new), translation pipeline tests

- [ ] Add failing tests for a per-chapter Russian audio action that leaves original chapter text/audio untouched and records translation text, language, model, and independent outcome.
- [ ] Add failing tests for a book-level remaining-chapters action that skips successful translation records and only retries completed chapters after explicit confirmation.
- [ ] Implement chapter-specific and remaining-chapter actions using currently selected translator model and independent translated checkpoints; preserve completed safe work when resuming.
- [ ] Ensure callback authorization and expected chat/thread/message-book association are checked before state changes or sends.
- [ ] Test stale callbacks, wrong owner/chat/thread, skip-success behavior, explicit retry, and original-state immutability.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/translation-callbacks.test.ts tests/book/translation-pipeline.test.ts`

Expected: post-voicing actions are scoped, resumable, and do not mutate original narration data.

## Task 7: Separate translated audio delivery and safe albums

**Files:**
- Modify: `src/book/types.ts`, `src/book/chapter-send.ts`, `src/book/final-album.ts`, `src/book/telegram-audio-merge.ts`, translated delivery path
- Test: `tests/book/translated-audio-delivery.test.ts` (new), relevant final-album/merge tests

- [ ] Write failing tests proving original and translated audio never share an album, batches are at most 10 items, a single item uses `sendAudio`, and translated chapter order/labels are retained.
- [ ] Add separate translated audio records, sent-group checkpoints, in-flight marker, and uncertainty marker; leave the existing original record schema/checkpoints independent.
- [ ] Persist a durable pre-send fence and successful group checkpoint separately for translated delivery. On unknown send outcome, mark only that translated group uncertain and require explicit confirmation before another attempt.
- [ ] Validate translated audio duration using translated text and ensure model/source changes cannot make stale output appear current.
- [ ] Run translated delivery, final album, and original merge tests; verify original tests still pass.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book/translated-audio-delivery.test.ts tests/book/final-album.test.ts tests/book/telegram-audio-merge.test.ts`

Expected: separated albums, Telegram size constraints, single-audio path, and ambiguous delivery behavior pass.

## Task 8: Localization and complete acceptance coverage

**Files:**
- Modify: `src/i18n/{de,en,es,fr,ru,zh}.ts`
- Modify tests: `tests/book/*translation*.test.ts`, relevant i18n tests

- [ ] Ensure all translation controls, status/progress, success/failure, retry/confirmation, and translated-audio labels exist in each supported book-interface locale.
- [ ] Add/extend tests checking key parity and relevant localized labels/messages without asserting unrelated prose.
- [ ] Run the complete focused book test set; verify all ten acceptance criteria from the approved spec map to at least one test.
- [ ] Self-review changed files for TypeScript strictness, ownership boundaries, cache correctness, and independent progress state.

Run: `npm test -- --maxWorkers=1 --no-file-parallelism tests/book`

Expected: all book tests pass, including inherited audio recovery tests.

## Task 9: Final verification and feature-branch commit

**Files:** all task-owned feature files and tests; do not stage unrelated WIP separately unless explicitly part of this authorized work.

- [ ] Run `npm run build`, `npm run lint`, full serial suite `npm test -- --maxWorkers=1 --no-file-parallelism`, and `git diff --check` through owned PTY sessions, recording exact results.
- [ ] Review `git diff --stat`, full diff, and status; preserve any unrelated files and do not include them in the commit.
- [ ] Obtain independent reviewer GO; resolve any BLOCK before committing.
- [ ] Commit verified feature changes only with a conventional commit message. Do not bump version, edit changelog, tag, push, deploy, restart, or perform live Telegram posting.
- [ ] Report the exact changed files, commit, tests, independent review status, and any remaining limitations. For live testing, note the MCP API lacks a thread filter and topic IDs 12309/8166 are unmapped; do not guess.

Expected: all stated gates pass, independent review is GO, and only verified feature-owned files are committed on `feat/book-merge-telegram-audio`.

---

## Plan Self-Review

- Spec coverage: requirements for defaults, translator model separation, chunk translation/no fallback, post-voicing and remaining-chapter flows, translated text/audio state, cache identity, duration validation, safe checkpoints, album grouping, authorization/thread scope, localization, and acceptance testing each map to Tasks 2–9.
- Placeholder scan: no TBD/TODO steps; every action names concrete paths and runnable checks.
- Type consistency: translation model, language, chapter records, and separate delivery checkpoints are introduced in Task 2 before consumers in Tasks 3–7.
- Audio baseline: Task 1 explicitly gates translation work on currently green audio recovery tests and constrains any repair to reviewer-blocking defects.
