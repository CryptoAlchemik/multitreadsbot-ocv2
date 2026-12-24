# Verification — multitreadsbot-ocv2

## Targets

- CI: GitHub Actions workflow `.github/workflows/test.yml`.
- Staging: CI-ephemeral (`test.yml` / `e2e`, runs on pull_request and workflow_dispatch, not on push; implemented in PR #2).
- Production: `ocv2-bot` through `/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf`; read-only checks only.
- Telegram test chat: `-1003973780965` (private test group, user-provided 2026-12-23). E2E sends go only here.
- Telegram test bot: `@openprodbot`. Token is the repository secret `TEST_BOT_TOKEN`; chat and username are repository variables `TEST_CHAT_ID`, `TEST_BOT_USERNAME`. Never write the token in chat, files or logs.
- Telegram MCP account: the account already configured in the running Telegram MCP server. Do not record credentials or session strings here.

## Checks

| ID | Layer | Exact check | Target | Expected | Safe in production |
|---|---|---|---|---|---|
| build | static | `npm run build` | CI | Exit 0 | n/a |
| lint | static | `npm run lint` | CI | Exit 0 | n/a |
| types | static | `npx tsc --noEmit` | CI | Exit 0 | n/a |
| unit | unit | `npm test` | CI | Vitest exits 0 | n/a |
| bot-runtime | runtime | `OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf /var/opt/opencode-stack-scripts/opencode-stack.sh status ocv2-bot` | Production | Supervisor reports expected status; this alone does not prove app responsiveness | Yes, read-only |
| bot-e2e | bot | CI job `e2e`: `node scripts/e2e-smoke.mjs` (getMe username check, sendMessage to the test chat) | CI-ephemeral test bot/group | `e2e ok: bot @openprodbot delivered message ...` | No |
| bot-roundtrip | bot | Telegram MCP send/read round trip; exact tool call to be recorded once validated | test group | Expected reply in the dedicated test group | No |
| health | runtime | `bash -c 'set -a; . /var/opt/multitreadsbot-ocv2/.env; set +a; HEALTH_PIDFILE=/run/opencode-stack/ocv2-bot.pid node scripts/health-check.mjs'` (run from the repo root) | Production | Exit 0 `HEALTHY: telegram ok, bot @opekbot`; exit 1 `UNHEALTHY: ...` | Yes, read-only |
| rollback | runtime | Git revert + rebuild/redeploy procedure; exact command not yet validated | Staging drill | Prior behavior restored and health check passes | No |

## Smoke set

Run build, lint, typecheck, and unit tests in CI. Runtime health and Telegram round-trip remain unverified until their checks and dedicated test entities exist. Production checks are read-only; never send E2E messages to production users.

## Autodeploy gate

User selected activation only after a supervised deploy and forced rollback drill. The health command and CI e2e job exist (PR #2). The rollback command is still to be validated in a drill. If an entry is later added from the user's answers, its initial mode is `drill-pending`.
