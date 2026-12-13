# Telegram MCP and Delivery Reliability — Design Proposal

**Status:** Proposed design; no MCP migration or delivery guarantee is implied.

## Goals and boundaries

This proposal separates two independently reviewable topics: explicit operator-controlled MCP connectivity and reliable association of assistant completions with Telegram destinations. It does not claim that a particular historical response was or was not delivered. No configuration, service, or deployment action is authorized here.

## MCP ownership and safety

Before changing an MCP backend, inventory consumers and establish exclusive ownership of any stateful session resources using the backend's supported mechanism. Do not copy, relocate, regenerate, or concurrently open a session store as part of an unverified migration. Preserve a rollback path and stop if ownership is uncertain. Exact backend identity, configuration paths, and host state belong in protected operational records, not this public design.

## Delivery correlation

Capture the originating chat and optional thread for accepted prompts. Where supported, resolve completion events to that route and pass streamed and recovery paths through one deduplication gate keyed by stable OpenCode assistant message identity. Missing identity or route remains unresolved; never guess. Record Telegram message identifiers only after a successful response.

Telegram sends and local persistence are not transactional. Document the ambiguity window and do not promise exactly-once delivery. Keep bodies, credentials, authorization headers, and database contents out of logs. Any retained IDs should be limited to what is needed for diagnosis.

## Verification outline

Future tests should exercise route persistence/restoration, duplicate and concurrent events, different messages within one session, missing-route behavior, Telegram failure, privacy redaction, and crash-window handling. MCP tests should verify ownership and rollback with isolated fixtures rather than live shared credentials or session data.
