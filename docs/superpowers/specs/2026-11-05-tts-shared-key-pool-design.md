# Shared Gemini Key Pool for Reply Audio — Design Proposal

**Status:** Design only. This document does not establish that a shared catalog or cooldown service exists.

## Scope and prerequisite

Explore applying explicit key selection and cooldown handling to Gemini reply audio while retaining existing provider/model/voice behavior. Reuse an already implemented and verified shared catalog/cooldown foundation; if none exists, this feature is blocked rather than duplicating it.

## Selection and recovery

Key selection is a global preference, separate from book-specific state. Resolve opaque identifiers against the current catalog. Missing selection, unavailable catalog, or active cooldown must fail closed; never silently switch accounts. On a confirmed quota response, persist a reliable cooldown before presenting manual selection/retry controls. A chooser must not itself issue a provider request. Non-Gemini paths and samples remain outside this proposal unless separately approved.

Pending retry state should retain the minimum necessary information, avoid persisting response text, and be invalidated if its safety properties cannot be guaranteed. Delivery ambiguity across provider, persistence, and Telegram boundaries must not be described as exactly-once.

## Security and policy

Do not expose keys, credential metadata, file names, or provider response bodies in UI, callbacks, persistence, or logs. Credential discovery and production state are not part of this public design. Use fabricated test values only. Cooldown timing, storage bounds, operation caps, and expiry are not defined here; use a documented provider/platform rule or a recorded measurement and applicable project limit ID before adoption.

## Verification outline

Future tests should cover catalog resolution, missing-key refusal, shared cooldown interaction, provider-specific request injection, callback authorization, duplicate claims, expiry, retry state, and non-disclosure. The shared foundation's API and single-writer semantics are hard prerequisites, not work to duplicate in this feature.
