# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html): bug fixes bump the patch
number (`0.21.0` → `0.21.1`), new features bump the minor number (`0.21.1` → `0.22.0`).
Each version lists its commit id(s) and has a matching git tag `vX.Y.Z`.

## [Unreleased]

## [0.28.0] - 2026-10-16

Commits: `98c70b1` (98c70b155bc1f9a29156f18844164ef96ebc1e4a)

### Added

- `/quotas` command: model usage report from the OpenCode database for the last 1h, 24h or 7d
  (tokens per provider/model and per project, provider quota errors) with window and refresh
  buttons.
- Optional CLIProxy account section in `/quotas` (account status, failures, retry times) enabled by
  `CLIPROXY_MANAGEMENT_KEY` (`CLIPROXY_MANAGEMENT_URL`, `OPENCODE_DB_PATH` are configurable); a
  rejected key is cached and never retried in a loop.

## [0.27.0] - 2026-10-16

Commits: `5eb799b` (5eb799bc8a151834a81fc42f0b5aca70d606a1ea)

### Added

- DevOps topic covers every `opencode-devops` CLI step: `/devops_guide` (where to start and the step
  order), `/devops_status`, `/devops_discover`, `/devops_tasks`, plus the existing `/devops_check`,
  `/devops_sync` and `/devops_report`; the topic keyboard has buttons for all of them.
- Every DevOps reply explains the result (status breakdown, repos without GitHub, created/updated
  issues, board stats, disabled Issues, error lines) and suggests the next command.
- `/devops_sync` previews issue and project-board changes and offers a "Push to GitHub" button that
  runs the live sync; the result is also posted to the DevOps topic.
- The pinned DevOps card shows active tasks, tracked issues, the last live sync and the boards link.

### Changed

- The DevOps watchdog scheduler starts at boot from the remembered DevOps chat (or the first known
  group), so `/devops` is no longer needed after each restart.
- The bot runs the CLI with `GH_CONFIG_DIR=/root/.config/gh` and shows the tail of CLI errors.

## [0.26.0] - 2026-10-16

Commits: `1829c00` (1829c0022ef3d4de876b0662c94e7967cde36995)

### Added

- `/open` folder browser shows the assigned project tag in front of folders that are projects with
  a tag (for the currently selected server).

## [0.25.2] - 2026-10-15

Commits: `c07e21f` (c07e21f27bc3239152c713abc5ed287bc87558f1)

### Fixed

- Final delivery never ran for V2 sessions, so the TTS reply buttons and automatic voice replies
  did not appear. Session events without a `location` (such as `session.execution.succeeded`) were
  dropped by the event dispatcher; they are now routed by the last known directory of their
  session, or to all subscribers when the session is unknown.
- `session.execution.succeeded` is now treated as a completion signal by the summary aggregator.

### Changed

- Added debug logs for completion signals and final delivery.

## [0.25.1] - 2026-10-15

Commits: `3ae5c33` (3ae5c33a630c96579119ed9abb9ab72a9c2f025b)

### Removed

- The "Remain Anonymous" check in the `/remote_se` wizard (added in 0.23.0) and its Retry /
  "Continue anyway" prompt. Telegram ignores this right for bots, so it cannot make the bot write
  on behalf of the group; the wizard no longer asks about it.

## [0.25.0] - 2026-10-15

Commits: `951b0db` (951b0db098523fbe0c4cf7375fa82a1f7156a523)

### Added

- Per-project topic tag in `/open`: after a project is selected, a "Project tag" button asks for an
  emoji or short text (sent as a message). Topics of that project are named `<tag>: <session title>`
  (for example `❤️: Fix bug`). When the tag changes, the bot asks whether to apply it to new
  sessions only or to new and existing sessions (existing topics are renamed). The tag can be removed
  the same way. Tags are stored per server and project in `settings.json` (`projectTags`) and are kept
  when a session is renamed.
- `/open` → "Create folder" now asks for the folder name as a text message (validated, with a cancel
  button and a message when the folder already exists) and then returns to the folder browser.

### Changed

- `formatTopicTitle` accepts an optional project tag and keeps it when the title is truncated.

### Removed

- The auto-generated `new-project-<time>` folder name in `/open`.

## [0.24.0] - 2026-10-15

Commits: `db4aa27` (db4aa27dfd1e73887a9d77f2d84e17ba90021de2)

### Added

- `/remote_se` settings card for an existing remote session: shows the chat, topic, allowed users and
  approval mode, with buttons to edit users, switch the approval mode (admin/local), delete the
  binding, and go back to the list. The edit/mode/delete flow had been lost in the multi-server port.

### Changed

- `/remote_se` menu labels are clearer: existing sessions are listed as "Configure: <topic name>" and
  the create button reads "Connect a new remote session", so they no longer look like two "new
  session" menus.
- The bot version is now read from `dist/build-info.json` written by `npm run build`, so the reported
  version always matches the compiled code (it falls back to `package.json` only without a build).

## [0.23.0] - 2026-10-14

Commits: `6944df0` (6944df03f18c63e3277fcafc043a47161ea565ba)

### Added

- `/remote_se` now checks that the bot is an anonymous administrator ("Remain Anonymous") in the
  target group, so its messages are signed with the group name. If not, the wizard explains how to
  enable it and offers Retry or "Continue anyway"; other permission problems still block the wizard.

## [0.22.1] - 2026-10-12

Commits: `2bff784` (2bff784356709c3a2fac346feb8cff8c32bba62d)

### Fixed

- Permission requests and questions raised by subagent (child) sessions are now shown in the topic
  of the parent session, both live and by the periodic permission recovery. Before, they were
  dropped, so the run hung until OpenCode interrupted it.
- A run interrupted by the server (`shutdown` / `inactivity`) now posts a notice in the topic
  instead of ending silently.
- Messages from unauthorized members of a group no longer clear the bot command menu for the
  whole group.
- Users granted access through `/remote_se` lost it once their remote topic was ended, because
  the allow list lived only on that topic binding. The list is now also stored per group
  (`groups.<chatId>.allowedUserIds`) and gives access in every topic of that group; in General
  they can still use only `/new` and `/status`.

### Changed

- Diagnostics: incoming text logs `threadId`, `is_topic_message` and the resolved scope; each early
  exit of the prompt handler logs its reason; unauthorized attempts log the chat id.

## [0.22.0] - 2026-10-12

Commits: `0c3b51e` (0c3b51e98ff94624291eadf4e1f9fea34ac48c19)

### Added

- Orchestration mode: a `🎼 Orchestration` reply-keyboard button (in General it replaces the
  "New Session Defaults:" label, in topics it is an extra row). The setup flow picks the
  subagent model (or session default) and a permission level: ask for everything, allow
  everything, or custom per-category (edit / shell / web / external directories → allow/ask/deny).
- When enabled, the bot injects an orchestrator system prompt into the session through
  OpenCode session instructions (key `telegram-bot.orchestration`) and applies session
  permission rules (inherited by subagents); disabling removes both. Settings are stored
  per scope and inherited by new topics created from General.
- Selecting a project in General posts a message that starts with the project name and the
  worktree path, and pins it (previous pins are kept).

### Changed

- Keyboard layout options for General/topic scopes are built by one helper
  (`getMainKeyboardOptionsForScope`) instead of duplicated blocks.

## [0.21.0] - 2026-10-12

Commits: `b4a9205` (b4a9205cb119bda05567ff79a78186121eb01b4b)

### Added

- `/service` accepts either the service id or the display name shown in `/status`
  (case-insensitive, names with spaces allowed), e.g. `/service restart OpenCode V2 (secondary)`.
- `/service` without arguments shows the live service list as `id (name)`; `supervisor` is excluded.
- i18n keys `service.usage_with_list` and `service.unknown` (en, ru).
- Versioning rule in `AGENTS.md` and this changelog.

### Changed

- `/service` now uses the live service list from the stack script (the same source as `/status`)
  instead of a hard-coded list; unknown service names are rejected with the current list.
- Stack status fetching/parsing moved to `src/service/stack-services.ts` and shared by `/status`
  and `/service`.

### Removed

- Hard-coded service list from the `service.usage` text.

[Unreleased]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.28.0...HEAD
[0.28.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.2...v0.26.0
[0.25.2]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.1...v0.25.2
[0.25.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.25.0...v0.25.1
[0.25.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/CryptoAlchemik/multitreadsbot-ocv2/releases/tag/v0.21.0
