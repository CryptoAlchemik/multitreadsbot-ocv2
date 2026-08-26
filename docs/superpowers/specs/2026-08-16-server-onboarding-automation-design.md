# Server Onboarding Automation Design

## Context

The bot already supports multiple OpenCode servers through `servers.json` and the `/servers` selection command. Adding a new server is currently manual: prepare the remote host, restore the stack, configure SSH access, add a `servers.json` entry, and restart the central bot.

This design automates that path while keeping the restore logic owned by the existing backup repository at `/var/opt/opencode-stack-backup`.

## Goals

- Add a CLI command that accepts a server IP address and an SSH private key path.
- Add a Telegram command flow where `/server <IP>` accepts the IP first, then asks for the SSH key path.
- Reuse the same onboarding implementation from CLI and Telegram.
- Use the backup restore kit as an external contract instead of copying restore logic into this bot.
- Add or update `servers.json` safely and deterministically.
- Verify the remote stack enough that the user can immediately select the new server through Telegram.

## Non-Goals

- Do not store private key contents in `servers.json`.
- Do not commit or print secrets.
- Do not replace `/servers`; it remains the selection UI.
- Do not make the Telegram bot run on remote data-plane servers.
- Do not embed the full `/var/opt/opencode-stack-backup` restore implementation in this repository.

## Existing Sources Of Truth

- `servers.json` remains the source of truth for OpenCode server registry entries.
- `opencode-stack.services.conf` remains the source of truth for local stack service inventory.
- `/var/opt/opencode-stack-backup/bootstrap-restore.sh` remains the source of truth for restoring the backup stack on a new server.
- The central bot host owns the Telegram bot process. Remote servers must keep `TELEGRAM_BOT_ENABLED="0"` to avoid Telegram `getUpdates` conflicts.

## Recommended Approach

Use a shared onboarding service with thin CLI and Telegram wrappers.

### Option A: CLI Only

Add only a CLI command such as:

```bash
opencode-telegram-group-topics-bot server add 203.0.113.10 --key /root/.ssh/new-server
```

Trade-off: simplest implementation, but it does not satisfy the Telegram workflow.

### Option B: Telegram Only

Add `/server <IP>` and keep all orchestration inside the bot handler.

Trade-off: convenient from mobile, but duplicates command parsing and makes the bot handler own too much deployment logic.

### Option C: Shared Onboarding Service

Create a small domain service that performs validation, SSH alias generation, optional remote restore, remote stack verification, and `servers.json` mutation. CLI and Telegram both call it.

Trade-off: slightly more structure, but it avoids duplication and is easier to test.

This is the recommended approach.

## User Interfaces

### CLI

Initial command shape:

```bash
opencode-telegram-group-topics-bot server add <ip> --key <path> [--name <name>] [--id <id>] [--dry-run]
```

Defaults:

- `id`: generated from the IP address, for example `server-203-0-113-10`.
- `name`: generated as `OpenCode 203.0.113.10`.
- `api.url`: generated as `https://203.0.113.10` unless overridden later by config.
- `api.username`: `opencode`.
- `api.passwordEnv`: generated from the server id, for example `OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD`.
- `management.mode`: `stack`.
- `management.sshHost`: generated SSH alias.
- `management.stackScript`: `/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh`.
- `management.statusFormat`: `json`.
- `policy.requiresConfirmation`: `true` for remote servers.

The CLI prints a summary of the planned changes and the password environment variable that must exist in the central bot environment.

### Telegram

Command flow:

1. User sends `/server 203.0.113.10`.
2. Bot validates the IP address and starts an interaction in the current scope.
3. Bot asks for the SSH private key path.
4. User sends `/root/.ssh/new-server`.
5. Bot runs the same onboarding service used by CLI.
6. Bot replies with success, failure, or dry-run output.

If `/server` is sent without an IP address, the bot replies with usage text:

```text
Usage: /server <ip>
```

`/servers` remains the command for selecting an existing server.

## Onboarding Flow

The shared service should run these steps:

1. Parse and validate the IP address.
2. Validate that the SSH key path is absolute and exists on the central bot host.
3. Derive stable `serverId`, `serverName`, `sshHost`, and `passwordEnv` values.
4. Ensure SSH access works with `ssh -i <key> root@<ip> true`.
5. Ensure the remote restore kit exists or bootstrap it from GitHub.
6. Run `/var/opt/opencode-stack-backup/bootstrap-restore.sh` remotely with the configured credentials archive and optional age identity.
7. Ensure remote bot data-plane safety by setting `TELEGRAM_BOT_ENABLED="0"` in remote stack config.
8. Verify the remote stack script responds with `status --json`.
9. Add or update the `servers.json` entry.
10. Return a structured result for CLI or Telegram formatting.

## Restore Kit Contract

The bot should treat `/var/opt/opencode-stack-backup` as an external deploy adapter.

Default remote commands:

```bash
mkdir -p /var/opt
test -d /var/opt/opencode-stack-backup/.git || git clone https://github.com/CryptoAlchemik/opencode-stack-backup.git /var/opt/opencode-stack-backup
cd /var/opt/opencode-stack-backup
./bootstrap-restore.sh --credentials=/var/opt/opencode-stack-configs.tar.age
```

If an age identity is configured:

```bash
./bootstrap-restore.sh --credentials=/var/opt/opencode-stack-configs.tar.age --identity=/root/opencode-stack-age-key.txt
```

These paths should be configurable through environment variables so the bot can adapt without code changes:

- `SERVER_ONBOARDING_RESTORE_REPO_URL`
- `SERVER_ONBOARDING_RESTORE_DIR`
- `SERVER_ONBOARDING_CREDENTIALS_ARCHIVE`
- `SERVER_ONBOARDING_AGE_IDENTITY`
- `SERVER_ONBOARDING_REMOTE_STACK_SCRIPT`

## Config Mutation

Add a dedicated registry writer module instead of editing `servers.json` directly in handlers.

Required behavior:

- Create `servers.json` if it does not exist, preserving legacy default behavior.
- Preserve existing servers and `defaultServerId`.
- Update an existing server with the same id only when the command is explicitly allowed to update.
- Write formatted JSON with a trailing newline.
- Never write private key material into `servers.json`.

Example entry:

```json
{
  "id": "server-203-0-113-10",
  "name": "OpenCode 203.0.113.10",
  "enabled": true,
  "api": {
    "url": "https://203.0.113.10",
    "username": "opencode",
    "passwordEnv": "OPENCODE_SERVER_SERVER_203_0_113_10_PASSWORD"
  },
  "management": {
    "mode": "stack",
    "sshHost": "opencode-203-0-113-10",
    "stackScript": "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
    "statusFormat": "json"
  },
  "policy": {
    "requiresConfirmation": true,
    "protectedActions": ["prompt", "stop", "restart", "service"]
  }
}
```

## SSH Handling

First version should avoid modifying global SSH config unless necessary. Use explicit SSH options in commands:

```bash
ssh -i <key> -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new root@<ip> <command>
```

The generated `management.sshHost` can be the host string or alias used by the stack-management layer. If that layer requires a named alias, add a separate optional step to write a managed SSH config block under a bot-owned file, not by editing unrelated user SSH config lines.

## Error Handling

Return typed failure stages:

- `invalid_input`
- `ssh_key_missing`
- `ssh_connection_failed`
- `restore_failed`
- `remote_stack_failed`
- `config_write_failed`

CLI should print concise stderr messages and exit non-zero. Telegram should reply with a short failure summary and the failed stage.

## Testing Strategy

Use TDD and keep the service testable without real SSH:

- Unit-test IP parsing and generated ids/env names.
- Unit-test `servers.json` create/update behavior using a temp directory.
- Unit-test CLI argument parsing for `server add`.
- Unit-test Telegram `/server <IP>` starts an interaction and asks for key path.
- Unit-test key-path reply invokes onboarding and clears interaction on success/failure.
- Integration-style tests should fake command execution at the executor boundary, not mock the full service.

## Rollout Plan

1. Add domain types and generation helpers.
2. Add `servers.json` writer tests and implementation.
3. Add command-executor boundary and onboarding service tests.
4. Add CLI parser support and CLI command runner.
5. Add Telegram `/server` command and key-path interaction.
6. Add localized command descriptions and documentation updates.
7. Verify with `npm run build`, `npm run lint`, and `npm test`.

## Open Decisions

- Whether the first version should run full remote restore by default or require `--restore` with config-only mode as the default.
- Whether HTTPS and Basic Auth are always available after restore, or whether API URL should default to an explicit configured template.
- Whether the Telegram command should be restricted to the General topic/control lane only.

For implementation without more input, use these defaults:

- Full restore is enabled by default.
- API URL defaults to `https://<ip>`.
- `/server` is available only to authorized users and should behave like other administrative commands.
