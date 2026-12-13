# Whisper-book Audio and Key Selection — Design Proposal

**Status:** Design only; no implementation, credential discovery, or runtime change is implied.

## Proposed user behavior

Consider an optional per-book setting for sending intermediate audio parts, default off, while preserving the merged chapter output. Filenames should be readable, localized where appropriate, and safely sanitized. The preference must be persisted per book and must not cause completed audio to be silently skipped or resent.

For Gemini book synthesis, consider explicit manual selection among validated catalog entries and per-key cooldowns. Preserve the existing configured primary behavior. Never automatically switch or replay a failed request on another key. Missing/removed selections must not silently resolve to a different account.

## Trust and persistence boundaries

Credential parsing, if separately authorized, must use strict schema and filesystem validation; secrets and identifying metadata remain in memory only as required and never appear in logs, callbacks, persistence, or UI. Public documentation must not describe real credential locations, file structure discoveries, account identities, or deployment state.

Persist only opaque selection identifiers and cooldown instants, with verified atomic write and writer ownership semantics. If those properties cannot be established, the feature must fail closed or remain blocked. Store cooldown instants in UTC and use an explicit configured timezone for display, with a visibly labeled UTC fallback.

## Error behavior and unresolved policy

Only confirmed quota/rate-limit responses may trigger cooldown handling. Honor documented provider retry metadata when valid. Any fallback cooldown, maximum horizon, file-size ceiling, filename cap, or retry behavior requires an applicable source or recorded measurement and registered limit ID. Do not copy historical numeric examples into the contract. The provider/account entitlement and retry-hint semantics remain unverified until independently established.

## Verification outline

Future tests should cover default-off part delivery, safe filenames, restart/resume behavior, key selection and removal, cooldown persistence/reload, explicit timezone formatting, no automatic account switch/replay, and secret redaction. Tests must use fabricated credentials and fake provider endpoints. This proposal authorizes no live credential reads, provider calls, service changes, or deployment.
