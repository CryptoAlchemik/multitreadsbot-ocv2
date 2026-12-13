# Telegram Delivery Reliability — Implementation Plan

> Proposed work only. This plan does not assert that reconciliation or durable delivery deduplication currently exists.

**Goal:** Safely correlate OpenCode assistant completions with their originating Telegram route and avoid duplicate delivery where stable evidence permits.

## Constraints

- Reinspect current source paths and APIs in the implementation worktree; line numbers and file maps from earlier drafts are intentionally omitted.
- Use a stable server-scoped OpenCode assistant message identity. Do not deduplicate by session or response text.
- If identity or route is missing, do not guess a destination.
- Record Telegram message identifiers only after a successful API response. Never claim exactly-once delivery across Telegram and local persistence.
- Do not log message bodies, credentials, authorization data, or sensitive database contents.
- No numeric retry, timeout, retention, or storage limit is specified; use an existing registered policy or leave it undefined.

## Work sequence

1. Inspect accepted-prompt and completion paths; test persisted route restoration and server scoping.
2. Add a minimal deduplication/state boundary only if existing persistence cannot provide it; verify concurrency and restart semantics rather than assuming atomicity.
3. Route streamed completion and any supported reconciliation through the same gate.
4. Add privacy-safe structured diagnostics and tests for unresolved route, send failure, duplicates, and ambiguous crash windows.
5. Run focused tests and repository quality gates; review the final diff against the design and current code.

Do not modify MCP configuration, service lifecycle, deployment, or historical delivery conclusions as part of this plan.
