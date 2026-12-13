# Whisper Model Selection — Historical Design Proposal

**Status:** Historical proposal, not current runtime documentation. Verify current source and deployment independently before relying on any detail.

## Original intent

The proposal explored a global STT model selection shared by voice and transcription flows, a `/whisper_model` control in the General topic, model availability checks, optional prewarming, and explicit confirmation before applying settings that require service changes. It also proposed synchronizing a selected model with a separate client through that client's supported API.

These are project requirements from the proposal, not claims that the command, settings, API synchronization, downloads, or service controls exist today. Current command registration must be checked in `src/bot/commands/definitions.ts`; current behavior must be checked against its registered handlers and configuration.

## Safety and implementation boundary

Any future setting that changes a service, downloads a model, or restarts a process requires a separate implementation and operational approval. Do not copy production paths, unit names, observed state, backup names, or live configuration values into general documentation. Use placeholders and the documented deployment procedure instead.

The model allowlist, defaults, idle policy, prewarm support, download API, client synchronization contract, input ranges, and polling behavior are undefined by this historical proposal unless verified by current source or official documentation. Numeric values are not an active contract and must not be adopted without applicable evidence and a registered limit ID.

## Verification outline

Future tests should cover command registration/handler behavior, model validation, staged versus applied state, explicit confirmation gates, failure handling, and mocked external APIs. Production health or service checks are outside a design-only change.
