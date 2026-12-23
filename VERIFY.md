# Verification — multitreadsbot-ocv2

## Targets

- CI: GitHub Actions workflow `.github/workflows/test.yml`.
- Staging: CI-ephemeral (`test.yml` / `e2e` is the selected target, but the E2E job is not implemented yet).
- Production: `ocv2-bot` through `/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf`; read-only checks only.
- Telegram test chat: `-1003973780965` (private test group, user-provided 2026-12-23). E2E sends go only here.
- Telegram test bot: not set yet. The token must be entered by the user directly into the GitHub repository secret store; never in chat or in files.
- Telegram MCP account: the account already configured in the running Telegram MCP server. Do not record credentials or session strings here.

## Checks

| ID | Layer | Exact check | Target | Expected | Safe in production |
|---|---|---|---|---|---|
| build | static | `npm run build` | CI | Exit 0 | n/a |
| lint | static | `npm run lint` | CI | Exit 0 | n/a |
| types | static | `npx tsc --noEmit` | CI | Exit 0 | n/a |
| unit | unit | `npm test` | CI | Vitest exits 0 | n/a |
| bot-runtime | runtime | `OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf /var/opt/opencode-stack-scripts/opencode-stack.sh status ocv2-bot` | Production | Supervisor reports expected status; this alone does not prove app responsiveness | Yes, read-only |
| bot-roundtrip | bot | Telegram MCP send/read round trip; exact tool call to be recorded once the test bot and private group are provisioned | CI-ephemeral test bot/group | Expected localized reply in the dedicated test group | No |
| health | runtime | Dependency-aware app + Telegram health command not yet implemented | Staging | App responds and Telegram dependency is reachable | No |
| rollback | runtime | Git revert + rebuild/redeploy procedure; exact command not yet validated | Staging drill | Prior behavior restored and health check passes | No |

## Smoke set

Run build, lint, typecheck, and unit tests in CI. Runtime health and Telegram round-trip remain unverified until their checks and dedicated test entities exist. Production checks are read-only; never send E2E messages to production users.

## Autodeploy gate

User selected activation only after a supervised deploy and forced rollback drill. No allowlist entry is present while the exact health and rollback commands and Telegram staging job are missing. If an entry is later added from the user's answers, its initial mode is `drill-pending`.
