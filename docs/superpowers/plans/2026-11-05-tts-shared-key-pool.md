# Shared Gemini Key Pool for Reply Audio — Implementation Plan

> Future work only; no runtime configuration, credentials, or service changes are included.

## Hard prerequisite

Verify that an approved shared key catalog and cooldown foundation has landed and passed its own tests/review. It must define explicit primary selection, missing-ID behavior, durable cooldown semantics, and safe writer ownership. If any prerequisite is absent, stop this feature rather than implementing a second pool.

## Work sequence

1. Add a global opaque key-selection preference without changing book or scoped settings.
2. Route supported Gemini reply-audio paths through one decision boundary; leave non-Gemini paths unchanged.
3. Add bounded, appropriately authorized manual chooser/retry behavior only after the foundation contract is known.
4. Verify cooldown persistence precedes user controls; missing/invalid selection and unavailable storage fail closed.
5. Test callback binding, concurrent claims, restart semantics, provider errors, and sensitive-data non-disclosure with fabricated keys and fake endpoints.
6. Run focused tests and repository quality gates; review before any separate integration or release decision.

Do not add numeric caps, TTLs, or retry counts from historical drafts as active policy. Each needs an applicable official source or measurement and a registered L-ID. Do not inspect live credential values or make provider requests.
