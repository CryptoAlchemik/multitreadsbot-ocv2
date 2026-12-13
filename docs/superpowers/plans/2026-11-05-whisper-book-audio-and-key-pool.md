# Whisper-book Audio and Key Selection — Implementation Plan

> Future work only. This plan does not authorize credential access, live provider calls, service changes, or deployment.

## Preconditions

- Start from current mainline in an isolated worktree; inspect current book, TTS, settings, and localization boundaries.
- Confirm whether an approved shared key/cooldown foundation exists. Do not duplicate it.
- Agree and register any numeric policy before implementation. This plan intentionally sets no file cap, retry/cooldown fallback, retention, queue, or filename limit.
- Use fabricated credentials and provider mocks only; never inspect live credential values or production environment files.

## Work sequence

1. Add per-book intermediate-part preference with default off; preserve merged chapter delivery.
2. Add focused filename sanitation and localization tests.
3. If the shared foundation is verified, integrate explicit book-key selection without silent fallback or auto-retry.
4. Persist cooldown state only with demonstrated atomicity and writer ownership; render exact UTC instants using explicit timezone configuration.
5. Test restart behavior, manual selection, quota classification, redaction, and unchanged existing paths.
6. Update product documentation after behavior and policy are implemented and verified; run repository quality gates.

Credential parsing details and deployment-specific state are out of scope for published docs. Any design that depends on unverified provider behavior remains blocked until evidence is available.
