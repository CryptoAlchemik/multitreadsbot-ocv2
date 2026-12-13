# Book Translation Design

**Status:** Proposed design; no implementation or runtime behavior is implied.

## Goal and scope

Offer optional Russian narration alongside the existing book-audio workflow, without changing source text or original audio. Translation may be enabled for a book before narration or requested for an already voiced chapter. This proposal does not assert that these controls or translation pipeline exist today.

## User experience and behavior

- Translation during narration is an explicit per-book choice, off by default. When enabled, translate each source subchunk to Russian and synthesize only the translated text.
- A separate action may translate and voice an existing chapter. A book-level operation may process remaining chapters, skipping successful translations unless the user explicitly requests retry.
- Original and translated progress, artifacts, and delivery remain separate. Translation failures never silently fall back to source-language synthesis or mark incomplete work successful.
- All callbacks retain existing book ownership and chat/thread checks. User-facing text uses the project's i18n system.

## Data, cache, and recovery

Persist translation state separately from original narration state. Store target language, translator identity, translated text/artifact references, progress, and delivery checkpoints. Existing books without these fields remain equivalent to translation disabled. Cache identity must distinguish source text, translation, translator, and relevant synthesis configuration. Validate duration against the text actually synthesized.

Resume only from verified checkpoints. An ambiguous Telegram send must not be silently repeated or marked delivered; retain an explicit uncertain state and require an explicit recovery decision. Do not claim exactly-once delivery.

## Delivery and implementation constraints

Keep original and translated audio in separate albums, preserve chapter order, and use the Telegram Bot API's documented media-group cardinality. A one-item group should use the supported single-audio method. Confirm the current API contract and implementation path during any future implementation rather than relying on this proposal as evidence of current behavior.

The translator client/model API, persistence schema, artifact retention, callbacks, and exact UX remain implementation decisions. Reuse compatible project infrastructure only after verifying its contract; do not assume TTS credentials can translate. No numeric retry, retention, or size limit is specified here; values must come from the applicable documented policy or remain undefined.

## Acceptance outline

Tests should cover default-off compatibility, translation-before-synthesis, no source fallback, original-state immutability, skip/retry rules, cache identity, duration input, resumable and uncertain delivery, album separation, ownership/thread guards, and localization. This document proposes requirements only; it is not proof that any criterion is implemented.
