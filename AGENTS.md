# AGENTS.md

Instructions for AI agents working on this project.

## About the project

**opencode-telegram-group-topics-bot** is a Telegram bot that acts as a mobile client for OpenCode.
This fork is optimized for Telegram forum topics: the General topic is the control lane, while individual topic threads act as scoped session lanes.

Functional requirements, features, and development status are in [PRODUCT.md](./PRODUCT.md).
This repo is a fork of `grinev/opencode-telegram-bot` with group-topics support added; if you need to review or port upstream changes, read [FORK_SYNC.md](./FORK_SYNC.md).

## Technology stack

- **Language:** TypeScript 5.x
- **Runtime:** Node.js 20+
- **Package manager:** npm
- **Configuration:** environment variables (`.env`)
- **Logging:** custom logger with levels (`debug`, `info`, `warn`, `error`)

### Core dependencies

- `grammy` - Telegram Bot API framework (https://grammy.dev/)
- `@grammyjs/menu` - inline keyboards and menus
- `@opencode/client` - official OpenCode V2 client
- `dotenv` - environment variable loading

### Test dependencies

- Vitest
- Mocks/stubs via `vi.mock()`

### Code quality

- ESLint + Prettier
- TypeScript strict mode

## Architecture

### Main components

1. **Bot Layer** - grammY setup, middleware, commands, callback handlers
2. **OpenCode Client Layer** - SDK wrapper and SSE event subscription
3. **State Managers** - thread-scoped session/project/settings/question/permission/model/agent/variant/keyboard/pinned
4. **Summary Pipeline** - event aggregation and Telegram-friendly formatting
5. **Process Manager** - local OpenCode server process start/stop/status
6. **Runtime/CLI Layer** - runtime mode, config bootstrap, CLI commands
7. **I18n Layer** - localized bot and CLI strings to multiple languages

### Data flow

```text
Telegram User
  -> Telegram Bot (grammY)
  -> Managers + OpenCodeClient
  -> OpenCode Server

OpenCode Server
  -> SSE Events
  -> Event Listener
  -> Summary Aggregator / Tool Managers
  -> Telegram Bot
  -> Telegram User
```

### State management

- Persistent state is stored in `settings.json`.
- Active runtime state is kept in dedicated in-memory managers.
- Session/project/model/agent context is synchronized through OpenCode API calls.
- The app is currently single-user by design.

## AI agent behavior rules

### Communication

- **Response language:** Reply in the same language the user uses in their questions.
- **Clarifications:** If plan confirmation is needed, use the `question` tool. Do not make major decisions (architecture changes, mass deletion, risky changes) without explicit confirmation.

### Git

See [GIT_WORKFLOW.md](./GIT_WORKFLOW.md) for branch isolation, preservation,
Git write preflight, and separate authorization requirements. The more
specific release, versioning, and parallel-work rules below still apply.

#### npm lockfile policy

- `package-lock.json` is the canonical dependency lockfile for this npm project.
- Change it only for an intentional dependency or package-metadata change, using
  the npm version/tooling selected by the project. Never edit it manually or
  copy it from another repository/worktree.
- Coordinate overlapping lockfile changes across branches and worktrees. When
  resolving conflicts, review the combined `package.json` and regenerate the
  lockfile once with npm; do not resolve lockfile conflicts by accepting one
  branch's file wholesale.
- Obtain separate user approval before making an independent dependency or
  lockfile change that is outside the task's explicitly intended manifest
  changes. Do not infer that approval from an unrelated task. The ordinary
  release helper's paired version updates to `package.json` and
  `package-lock.json` are part of that authorized release operation, not
  independent lockfile changes.
- Changing the package manager or lockfile policy itself requires explicit
  approval before making that change.

- **Commits:** Commit each completed, verified change set together with its version bump (see
  Versioning). Do not create other commits unless the user explicitly asks.
- **Commit messages:** Use [Conventional Commits](https://www.conventionalcommits.org/):
  `type(scope): summary`. Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `ci`.
  Mark breaking changes with `!` (`feat!:`) or a `BREAKING CHANGE:` footer.
- **Versioning (user rule, 2026-10-12):** Every completed change set bumps the version
  following [SemVer](https://semver.org/) (`MAJOR.MINOR.PATCH`). The commit type decides the bump:
  - only `fix`/`perf` → patch (`npm version patch --no-git-tag-version`), e.g. `0.21.0` → `0.21.1`;
  - any `feat` or behavior change → minor (`npm version minor --no-git-tag-version`),
    e.g. `0.21.1` → `0.22.0`; a change set mixing fixes and features is a minor bump;
  - breaking change (`!` / `BREAKING CHANGE`: config/CLI/command incompatibilities) → major,
    only with explicit user approval;
  - `docs`/`test`/`chore`/`ci`/`refactor`-only changes do not require a bump unless the user asks.
  - **Bump only when merging into `main` (user rule, 2026-10-20):** feature/fix branches and
    worktrees never touch `package.json`/`package-lock.json` version, `CHANGELOG.md` sections or
    `vX.Y.Z` tags; they carry plain conventional commits only. The version is computed from the
    current `main`, bumped, changelogged and tagged in one step at the moment the work lands on
    `main` (`release.sh` from the worktree, or `--direct` on `main`). Never run `npm version`,
    create release tags or write changelog sections by hand on a branch.
  - **Plain numeric patch rule (user correction, 2026-11-05):** fixes and performance-only
    changes use an ordinary numeric patch increment, regardless of which feature release they
    affect. Example: `0.37.0` → `0.37.1`; the next patch is `0.37.2`. Do not append feature-minor
    identifiers to prerelease suffixes. Use `release.sh patch ...`; there is no `--fix-of` mode.
  - the bump updates `package.json` + `package-lock.json`;
  - the running bot reports the version from `dist/build-info.json`, written by `npm run build`, so
    always run `npm run build` after the bump and before deploying/restarting; never deploy a
    `dist/` built before the bump.
- **Changelog:** [CHANGELOG.md](./CHANGELOG.md) follows [Keep a Changelog](https://keepachangelog.com/).
  Add a `## [X.Y.Z] - YYYY-MM-DD` section (newest on top, below `## [Unreleased]`) with groups
  `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security` (only non-empty ones), and
  update the compare/tag links at the bottom.
- **Release flow:** commit the change set with the bump and changelog entry, create an annotated
  tag on that commit (`git tag -a vX.Y.Z -m "vX.Y.Z" <commit>`), then add the commit id(s) to the
  version's changelog entry (follow-up `docs(changelog)` commit). Stage only files belonging to
  the change set; never sweep unrelated working-tree changes into the commit. Push commits/tags
  only when the user asks.
- **Parallel agents:** several agents may work in this repo at once, so never compute the next
  version, tag or changelog section by hand; use the lock-serialised helpers from
  `/var/opt/release-tools/scripts/` (clone of
  [CryptoAlchemik/release-tools](https://github.com/CryptoAlchemik/release-tools), see its README):
  - **Default — branch + worktree:** `new-change.sh <type>/<name>` creates the branch from the
    current `main` and a worktree at `../multitreadsbot-ocv2-worktrees/<name>` (`node_modules` is not
    shared: pass `--npm-ci`, or `--link-node-modules` if dependencies do not change). Commit the
    work there, then run `release.sh <patch|minor> --added "..." --fixed "..."` from the
    worktree: under the lock it rebases onto `main`, runs `npm run build`/`lint`/`test`, bumps,
    writes the changelog section and links, commits, tags `vX.Y.Z`, adds the `docs(changelog)`
    commit-id follow-up and fast-forwards `main`.
  - **Accepted — directly on `main`:**
    `release.sh <patch|minor> --direct --file <path> --message "type(scope): summary" --fixed "..."`
    (`--file` is repeatable) stages only the given paths plus `package.json`, `package-lock.json`
    and `CHANGELOG.md`.
  - `--dry-run` previews without changing anything; `major` needs `--allow-major` (and user
    approval). The scripts never push. A release does not deploy: still rebuild/restart via the
    stack script when the user asks.

### Process Management & Lifecycle

- **Start/Stop/Restart:** Always start, stop, and restart the bot or the OpenCode server on this host using the repo stack script `/var/opt/multitreadsbot-ocv2/opencode-stack.sh` with `OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf` (e.g., `OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf /var/opt/multitreadsbot-ocv2/opencode-stack.sh restart-service ocv2-bot`).
- **Bot restart:** restart only the bot with `restart-service ocv2-bot` (marker `ocv2-bot`, pidfile `/run/opencode-stack/ocv2-bot.pid`, log `/var/log/opencode-stack/ocv2-bot.log`). The bot runs inside the cgroup of `opencode-v2.service`, so `systemctl restart opencode-v2` also kills the bot.
- **Do NOT** execute raw background `npm start`, `node dist/index.js`, or manual process kills (`kill -9`) directly, as the supervisor process will auto-restart the bot causing multiple conflicting instances ('getUpdates' 409 Conflict errors). Always invoke the lifecycle commands through the stack script.
- **Single bot repo:** We work only with this repo (`/var/opt/multitreadsbot-ocv2`) and the bot launched from it (stack marker `ocv2-bot`). The old bot repos/instances (e.g. `/var/opt/opencode-tg-bot-test` and `/var/opt/opencode-telegram-group-topics-bot`) are retired: do not use, diagnose, restart, rebuild or reference them. When checking the running bot, always verify that the process cwd is `/var/opt/multitreadsbot-ocv2` (e.g. via the pidfile `/run/opencode-stack/ocv2-bot.pid`).

## Coding rules

### Language

- Code, identifiers, comments, and in-code documentation must be in English.
- User-facing Telegram messages should be localized through i18n.

### Code style

- Use TypeScript strict mode.
- Use ESLint + Prettier.
- Prefer `const` over `let`.
- Use clear names and avoid unnecessary abbreviations.
- Keep functions small and focused.
- Prefer `async/await` over chained `.then()`.

### Error handling

- Use `try/catch` around async operations.
- Log errors with context (session ID, operation type, etc.).
- Send understandable error messages to users.
- Never expose stack traces to users.

### Bot commands

The command list is centralized in `src/bot/commands/definitions.ts`.

```typescript
const COMMAND_DEFINITIONS: BotCommandI18nDefinition[] = [
  { command: "status", descriptionKey: "cmd.description.status" },
  { command: "new", descriptionKey: "cmd.description.new" },
  { command: "abort", descriptionKey: "cmd.description.abort" },
  { command: "sessions", descriptionKey: "cmd.description.sessions" },
  { command: "projects", descriptionKey: "cmd.description.projects" },
  { command: "rename", descriptionKey: "cmd.description.rename" },
  { command: "opencode_start", descriptionKey: "cmd.description.opencode_start" },
  { command: "opencode_stop", descriptionKey: "cmd.description.opencode_stop" },
  { command: "help", descriptionKey: "cmd.description.help" },
];
```

Important:

- When adding a command, update `definitions.ts` only.
- The same source is used for Telegram `setMyCommands` and help/docs.
- Do not duplicate command lists elsewhere.

### Logging

The project uses `src/utils/logger.ts` with level-based logging.

Levels:

- **DEBUG** - detailed diagnostics (callbacks, keyboard build, SSE internals, polling flow)
- **INFO** - key lifecycle events (session/task start/finish, status changes)
- **WARN** - recoverable issues (timeouts, retries, unauthorized attempts)
- **ERROR** - critical failures requiring attention

Use:

```typescript
import { logger } from "../utils/logger.js";

logger.debug("[Component] Detailed operation", details);
logger.info("[Component] Important event occurred");
logger.warn("[Component] Recoverable problem", error);
logger.error("[Component] Critical failure", error);
```

Important:

- Do not use raw `console.log` / `console.error` directly in feature code; use `logger`.
- Put internal diagnostics under `debug`.
- Keep important operational events under `info`.
- Default level is `info`.

## Testing

### What to test

- Unit tests for business logic, formatters, managers, runtime helpers
- Integration-style tests around OpenCode SDK interaction using mocks
- Focus on critical paths; avoid over-testing trivial code

### Test structure

- Tests live in `tests/` (organized by module)
- Use descriptive test names
- Follow Arrange-Act-Assert
- Use `vi.mock()` for external dependencies

## OpenCode SDK quick reference

The bot targets OpenCode V2 only (`@opencode/client`). There is no V1 fallback.
Create clients through `makeOpenCodeClient` in `src/opencode/client.ts` or
`getClientForServer` / `getClientForScope` in `src/server/`.

V2 methods take flat parameters, return data directly, and throw on errors
(there is no `{ data, error }` envelope).

```typescript
import { OpenCode } from "@opencode/client";

const client = OpenCode.make({
  baseUrl: "http://localhost:4097",
  headers: { Authorization: "Basic ..." },
});

const location = { directory: "/path/to/project" };

await client.session.list({ directory: location.directory, limit: 50 });
const session = await client.session.create({ location, title: "My session" });
await client.session.switchAgent({ sessionID: session.id, agent: "build" });
await client.session.switchModel({
  sessionID: session.id,
  model: { id: "gpt-5.5", providerID: "cliproxy" },
});
await client.session.prompt({ sessionID: session.id, text: "Implement feature X" });
await client.session.interrupt({ sessionID: session.id });
await client.session.remove({ sessionID: session.id });

await client.message.list({ sessionID: session.id, limit: 1, order: "desc", type: "assistant" });
await client.model.list({ location }); // { data: ModelInfo[] }
await client.agent.list({ location });
await client.command.list({ location });
await client.skill.list({ location });
await client.mcp.list({ location });
await client.permission.reply({ sessionID: session.id, requestID: "...", decision: "once" });

for await (const event of client.event.subscribe({ signal })) {
  // handle global V2 event; event.location?.directory scopes it
}
```

Helpers: `src/opencode/models.ts` (model lookup), `src/opencode/session/selection.ts`
(apply agent/model/variant to a session before prompting), `src/opencode/events.ts`
(global SSE stream with reconnects).

Full docs: https://opencode.ai/docs/sdk

## Workflow

1. Read [PRODUCT.md](./PRODUCT.md) to understand scope and status.
2. Inspect existing code before adding or changing components.
3. Align major architecture changes (including new dependencies) with the user first.
4. Add or update tests for new functionality.
5. After code changes, run quality checks: `npm run build`, `npm run lint`, and `npm test`.
6. Update checkboxes in `PRODUCT.md` when relevant tasks are completed.
7. Keep code clean, consistent, and maintainable.
