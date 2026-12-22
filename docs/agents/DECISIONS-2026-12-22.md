# Onboarding decisions — 2026-12-22

All choices below were answered by the user in the current OpenCode session on 2026-12-22. No secret values, phone numbers, or Telegram session credentials are included.

| Question | User decision | Reason / consequence |
|---|---|---|
| Q1 staging | CI-ephemeral | Use GitHub Actions for pre-deploy checks. Telegram E2E job still needs implementation. |
| Q2 Telegram E2E | Separate test bot and private group on production Telegram | Isolate all E2E sends from real users. The bot and group still need provisioning. |
| Q3 Telegram MCP | Use the account already running in the MCP server | Do not expose or copy its session credentials. |
| Q4 health | Dependency-aware app and Telegram check | Exact check is missing and must be implemented/verified. |
| Q5 rollback | Git revert + rebuild/redeploy | Exact procedure is not yet validated. |
| Q6 CI | Apply analyst's workflow proposal on a feature branch | Keep existing checks; propose CI improvements and secret scanning. |
| Q7 autodeploy | Enable only after successful supervised deploy and forced rollback | New entry starts `drill-pending`; it cannot become active before both pass. |
| Q8 board | Wait for production board hooks, then apply tracking | Current hook map marks board events missing; no direct GitHub/Projects fallback. |
| G-1 verification contract | A: CI plus explicitly unverified runtime checks | Avoid implying production readiness before checks exist. |
| G-2 CI / secret scanning | A: consolidate CI improvements and gitleaks | Apply the analyst proposal on a feature branch. |
| G-3 Telegram E2E | A: dedicated bot and private group | No real users' chats in tests. |
| G-4 readiness / rollback | A: verify before changing | Health and rollback commands remain unknown. |
| G-5 board | A: wait for/add task.spec hook | User requested waiting for production hook availability. |

## Blocked follow-up work

- After board hooks appear, create the onboarding board item and delivery tasks for the Telegram E2E job/test entities, dependency-aware health check, and rollback validation.
- Do not write an allowlist line until its deploy, health, and rollback commands are exact and safe. Back up the immutable allowlist before any authorized write. Use `drill-pending` for the first entry.
- Required drill: supervised deploy followed by forced rollback, each approved in-session; activate only after both pass.
