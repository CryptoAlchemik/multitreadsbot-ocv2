# Her Server Group-Topics Bot Follow-Up Spec

Status: future patch specification for `opencode-telegram-group-topics-bot` only.

## Scope

The bot is the only Telegram control surface for the Her restore stack. It connects to an already-running OpenCode server and manages multi-thread OpenCode sessions in Telegram forum topics.

Out of scope for this repository: restoring repositories, deleting retired services, configuring non-bot services, writing provider keys, and managing encrypted backup archives.

## Runtime Contract

- Use `TELEGRAM_BOT_TOKEN` as the bot token.
- Connect to OpenCode through `OPENCODE_API_URL`, expected to be `http://127.0.0.1:4416` on Her.
- Use `OPENCODE_SERVER_PASSWORD` only when the OpenCode server requires auth.
- Do not start OpenCode through the bot when the stack supervisor owns the process.
- Do not assume another Telegram control bot exists or is running.

## Multi-Thread Workflow

- `/projects` in the General topic must list projects visible through the selected OpenCode server.
- Project selection must persist per control scope.
- `/new` in the General topic must create a dedicated session topic for the selected project.
- Session topics must stream assistant status and final output without blocking other topics.
- `/status` must show the selected server, project, session state, and model state without leaking secrets.

## Startup And Provider Readiness

- Run bounded readiness checks against the configured OpenCode server before refreshing model catalog state.
- Represent server state explicitly as `disabled`, `starting`, `available`, or `unavailable`.
- Avoid repeated identical warnings when the OpenCode or provider endpoint is unavailable.
- Do not replace a stored user-selected model with a fabricated fallback model because of a temporary startup failure.

## Disk And Project Access Smoke Test

- The bot must surface project discovery failures from OpenCode as actionable status text.
- A Her smoke test must select or create a project outside `/var/opt` through OpenCode, then run `/projects` and `/new` from Telegram.
- The smoke test passes only when the new topic receives a working OpenCode session for that project.

## Acceptance Checks

- Only this group-topics bot is running as the Telegram control bot on Her.
- `/status` reports the direct OpenCode endpoint on `4416`.
- `/projects` can list projects exposed by OpenCode.
- `/new` creates a working dedicated topic for the selected project.
- Logs and Telegram messages do not expose bot tokens, OpenCode passwords, provider keys, authorization headers, or raw environment files.
