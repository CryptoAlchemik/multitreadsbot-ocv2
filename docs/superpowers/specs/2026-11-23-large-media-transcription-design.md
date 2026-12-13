# Large Media Confirmation and Chunked STT — Design Proposal

**Status:** Proposal only; these thresholds and timings are not current runtime guarantees.

## Goal and scope

Explore explicit consent for transcription of media above the existing baseline and sequential chunking of long audio. The deployed bot's current size, provider, and duration policies remain authoritative; this document does not enable larger uploads or change runtime behavior.

## Proposed user flow

For eligible larger files, a future implementation could request one-time confirmation bound to the exact chat, thread, message, and media identity before downloading. It should reject unsupported downloader capability, validate actual file size after download, and fail closed on ambiguous scope or stale callbacks. Existing ordinary-file handling should remain unchanged.

For long audio, a future implementation could extract audio, plan sequential source-ordered chunks with overlap, transcribe each in order, and conservatively reconcile duplicated boundary text. Provider byte and duration constraints remain independently authoritative. Do not truncate or deliver a partial transcript as complete.

## State, safety, and resource policy

Consent and job state should use an existing durable mechanism only if it can prove the needed claim/idempotency guarantees. Keep temporary media within validated private storage and clean only job-owned artifacts. Bound concurrency and storage using measured capacity or an approved policy; this proposal intentionally defines no numeric queue size, expiry, retry count, size ceiling, chunk duration, or overlap.

Telegram delivery and local persistence are not transactional. Record uncertainty rather than claiming exactly-once behavior or automatically repeating an ambiguous send. Keep media, credentials, raw callback tokens, provider payloads, and transcripts out of logs and public documentation.

## Verification outline

Future tests should cover confirmation scope, stale/replayed callbacks, downloader capability negotiation, trusted-root validation, actual-size enforcement, sequential chunk ordering, provider limits, boundary merging, cancellation, cleanup, and unchanged baseline behavior. Tests should use local fixtures and mocks rather than live Telegram, MCP, or STT calls.

No implementation or product checklist change is part of this proposal.
