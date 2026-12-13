# Large Media Confirmation and Chunked STT — Implementation Planning Outline

> Future work only. This plan is not evidence that the design is implemented or that its numeric examples are current policy.

## Preconditions

- Start from the then-current mainline in an isolated worktree and inspect current transcription, MCP, settings, and test seams.
- Obtain explicit product approval for size thresholds, consent expiry, resource ceilings, retry behavior, chunk sizing/overlap, and retention. Do not copy unregistered numbers from historical drafts into runtime behavior.
- Verify downloader capability and preserve canonical trusted-root/symlink validation. If capability cannot be positively established, fail closed.
- Confirm durable storage can provide the required claim semantics before promising restart safety.

## Work sequence

1. Define and test the size/capability decision boundary against the agreed policy.
2. Add durable consent state and atomic claim behavior, with scope, expiry, replay, and restart tests.
3. Connect confirmation UI and queue admission; guarantee no download before confirmation.
4. Add sequential timestamp/sample-based chunking that respects current provider limits.
5. Add conservative adjacent-boundary transcript assembly and failure/cancellation cleanup.
6. Localize user-facing behavior and update product documentation only after implementation policy is finalized.

## Verification

Use focused mocked tests and local media fixtures. Cover ordinary-file regression, consent scope, replay, negotiated capability, actual artifact validation, provider constraints, ordered calls, partial failures, cancellation, and cleanup. No live Telegram/MCP/STT calls are required. Run the repository's applicable build, lint, and test checks before review.

Queue sizes, byte budgets, timeout/retry counts, retention, file-size ceilings, and chunk timings are deliberately unspecified here. Resolve each from an official applicable source or documented measurement and the repository's limit registry before turning it into an active contract.
