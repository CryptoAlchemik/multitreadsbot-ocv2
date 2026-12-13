# Telegram MCP Media Adapter Design

**Status:** Proposed compatibility design; it does not describe the complete current runtime contract.

## Goal and scope

Allow a future transcription client to support a synchronous `download_media` MCP tool while retaining the asynchronous download flow already used by the current application. This proposal covers adapter selection and returned-file validation only; it does not authorize MCP configuration, server, or service changes.

## Selection and contract

At connection setup, inspect discovered tools and schemas. Prefer the complete asynchronous start/status pair if both tools are advertised. Otherwise accept the synchronous tool only when its input and result schemas match a deliberately narrow, explicitly supported contract. If neither contract is recognized, fail with an unsupported-capability error. Select once per connection; do not switch adapters after a request begins.

For the proposed synchronous contract, require an object input with `entity` (string) and `message_id` (integer), and an object success result with a string `path`. Treat discovery metadata and call results as untrusted until runtime validation succeeds. Do not infer support from tool names alone.

## Artifact trust boundary

Before a returned artifact reaches transcription, resolve it canonically and validate containment within the configured trusted download root, including symlinks. Require an existing regular file and enforce the currently effective size policy using observed filesystem metadata, not a server-provided claim. Reuse existing validation; never weaken it. The current async implementation and configuration remain authoritative for deployed behavior.

## Failures and tests

Invalid schemas/results, tool errors, missing files, non-regular files, path escapes, and size violations fail closed. No fallback is attempted after selection. Focused tests should cover priority, compatibility, malformed contracts, and trusted-root behavior with local fixtures and mocks.

No new timeout, retry, polling, retention, or size limit is defined by this proposal. Preserve the existing configured/runtime policy until a separately approved and evidenced policy change.
