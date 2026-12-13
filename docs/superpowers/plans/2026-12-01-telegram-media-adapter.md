# Telegram MCP Media Adapter — Implementation Plan

> Future implementation plan; the current asynchronous downloader remains the deployed contract unless source and tests prove otherwise.

**Goal:** Add a schema-validated synchronous download option without weakening existing asynchronous behavior or artifact security.

## Preconditions and constraints

- Reinspect current MCP discovery and transcription call paths from the implementation base; this plan deliberately avoids stale line references.
- Select once per MCP connection. Prefer the complete async start/status pair when present; accept sync only for a specifically validated contract. Never fallback after a request starts.
- Validate all MCP data from `unknown`; validate canonical trusted-root containment, symlinks, regular-file status, and current effective size policy before consumption.
- Do not alter server configuration, trusted-root settings, Telegram copy, or service lifecycle in the adapter change.
- Use existing registered limits; do not introduce independent numeric timeout, retry, polling, or file-size contracts.

## Work sequence

1. Add focused discovery-selection tests for async priority, recognized sync schemas, and unsupported contracts.
2. Route the existing async implementation through the selected boundary without changing its semantics.
3. Add sync response parsing and artifact validation tests using local temporary files and MCP mocks.
4. Prove invalid response, tool error, path escape, missing/non-regular artifact, and over-policy artifact never reaches transcription.
5. Run focused transcription tests, then applicable build/lint/test gates and inspect the final diff.

Do not modify or weaken canonical download-root and symlink validation to make a test pass.
