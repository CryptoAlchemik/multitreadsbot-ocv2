# Multi-Server Configuration Guide

This guide explains how to configure and run the OpenCode Telegram Bot against multiple OpenCode servers.

## Overview

The bot supports connecting to multiple OpenCode servers in parallel. A single central bot instance can coordinate tasks across different environments (such as dev, staging, and production).

Keep the two configuration responsibilities separate:

* `servers.json` is the registry and routing source. It owns API addresses, authentication environment-variable names, management mode, SSH aliases, target stack-script paths, and confirmation policy.
* `opencode-stack.services.conf` lives beside each target host's `opencode-stack.sh` and owns that host's enabled local services and service commands. It is not part of the server registry.

```
                      +-------------------+
                      |   Telegram Bot    |
                      +---------+---------+
                                |
      +-------------------------+-------------------------+
      | (TLS + Basic Auth)      | (TLS + Basic Auth)      | (TLS + Basic Auth)
      v                         v                         v
+-----+-------+           +-----+-------+           +-----+-------+
| Dev Server  |           | Staging Srv |           | Prod Server |
+-------------+           +-------------+           +-------------+
```

## Runtime Config Location

The multi-server setup is configured using a file named `servers.json`. The bot searches for this file based on its runtime mode:

* **Sources mode:** Looked up in the repository root folder (`./servers.json`).
* **Installed mode:** Looked up in the platform's standard application directory:
  * **macOS:** `~/Library/Application Support/opencode-telegram-group-topics-bot/servers.json`
  * **Windows:** `%APPDATA%\opencode-telegram-group-topics-bot\servers.json`
  * **Linux:** `~/.config/opencode-telegram-group-topics-bot/servers.json`
* **Custom mode:** Overridden by setting the `OPENCODE_TELEGRAM_HOME` environment variable, placing the configuration at `${OPENCODE_TELEGRAM_HOME}/servers.json`.

If the `servers.json` file is missing, the bot automatically falls back to single-server mode using the legacy environment variables from the `.env` file (e.g. `OPENCODE_API_URL`, `OPENCODE_SERVER_USERNAME`, `OPENCODE_SERVER_PASSWORD`).

---

## Configuration Schema (`servers.json`)

Here is the exact schema supported by the server registry:

```json
{
  "defaultServerId": "staging",
  "servers": [
    {
      "id": "dev-server",
      "name": "Development Server",
      "stage": "dev",
      "enabled": true,
      "api": {
        "url": "https://dev.opencode.example.com",
        "username": "opencode",
        "passwordEnv": "OPENCODE_DEV_PASSWORD"
      },
      "management": {
        "mode": "stack",
        "sshAlias": "dev-host",
    "stackScript": "/var/opt/opencode-stack-scripts/opencode-stack.sh",
        "statusFormat": "json"
      },
      "policy": {
        "requiresConfirmation": false
      }
    }
  ]
}
```

### Configuration Fields

| Field | Type | Description |
|---|---|---|
| `defaultServerId` | string | Optional. The server selected by default. Defaults to the first item in the list. **Warning:** This ID should reference an enabled server, as registry validation currently only checks for the existence of the ID; if omitted, the first configured server becomes the default even if it has `enabled: false`. |
| `servers` | array | Required. A list of server configuration blocks. |
| `servers[].id` | string | Required. Unique identifier for the server. |
| `servers[].name` | string | Required. Human-friendly name displayed in Telegram UI. |
| `servers[].stage` | string | Optional. Environment stage: `dev`, `staging`, `prod`, or `custom`. |
| `servers[].enabled` | boolean | Required. If false, the server is excluded from the `/servers` selectable list (but remains accessible if referenced directly by stored settings). |
| `servers[].api` | object | Required. API connection configuration. |
| `servers[].api.url` | string | Required. Public TLS-secured URL to the OpenCode API. |
| `servers[].api.username` | string | Optional. Basic Auth username (defaults to `opencode`). |
| `servers[].api.passwordEnv` | string | Optional. Environment variable name holding the API password. |
| `servers[].management` | object | Required. How the stack lifecycle is managed. |
| `servers[].management.mode` | string | Required. Supported modes: `stack`, `external`, `systemd`, `command`, `tunnel`. |
| `servers[].management.sshAlias` | string | Optional. SSH alias from `~/.ssh/config` for remote stack control. |
| `servers[].management.stackScript` | string | Required for `stack` mode. Path to `opencode-stack.sh` on the target host. Every whole-stack and named-service action uses this configured path. |
| `servers[].management.statusFormat` | string | Optional. A configuration field defined in the registry schema but not actively used for output selection or formatting changes in the current MVP (ServerManagementManager run actions append `--json` directly for status checks). |
| `servers[].policy` | object | Optional. Stage policy settings. |
| `servers[].policy.requiresConfirmation` | boolean | Optional. Forces confirmation menus before actions. |
| `servers[].policy.protectedActions` | array | Optional. List of actions needing confirmation: `prompt`, `start`, `stop`, `restart`, `commands`, `scheduledTask`, `service`. The currently registered confirmation flows are described below. |
| `servers[].goal` | object | Optional. Goal provider for `/goal` on this server. Missing means `{ "provider": "off" }`. |
| `servers[].goal.provider` | string | Required when `goal` is set. `off` disables `/goal`, `openchamber` uses an OpenChamber server, `omo` forwards to the OpenCode `goal` command (oh-my-openagent). |
| `servers[].goal.openchamber.url` | string | Required when provider is `openchamber`. Base URL of the OpenChamber server, e.g. `http://127.0.0.1:3011`. |
| `servers[].goal.openchamber.passwordEnv` | string | Optional. Environment variable holding the OpenChamber UI password. |

---

## Security Constraints

For security, observe these strict constraints:

1. **No SSH Private Keys in Configuration:** Never embed private keys, passwords, or credentials inside `servers.json`. Remote hosts are managed via standard SSH configurations. Define hosts and key pairs in `~/.ssh/config`.
2. **No Passwords or Tokens in JSON:** Use the `passwordEnv` field to specify which environment variable holds the password. Define the actual password in the bot's local `.env` file.
3. **Public APIs Require TLS and Authentication:** Any remote OpenCode instance must be served over HTTPS (TLS) with Basic Authentication enabled.
4. **Disable Remote Bot Polling:** When managing remote stacks, set `TELEGRAM_BOT_ENABLED="0"` in that host's `opencode-stack.services.conf` to avoid `getUpdates` 409 conflicts. The central control-plane bot will poll Telegram and communicate with the remote instance over its public HTTPS API.
5. **SSH Reverse Tunnel:** For a home OpenCode server behind NAT, see the [SSH reverse-tunnel setup guide](./ssh-reverse-tunnel/README.md). The home computer initiates the SSH connection; the central listener and home OpenCode API must remain loopback-only. The existing API route is monitored every minute; DOWN reminders repeat with doubling intervals up to 12 hours and can be muted for that outage, while recovery always alerts. The bot does not manage the home SSH service. The guide compares Windows/Linux OS process managers and OpenSSH options; the existing `tunnel` management mode is still not production-supported for this connection direction.

---

## Concrete Dev, Staging, and Prod Examples

### Development Server (Local Stack)
A development server running on the same host as the bot.

```json
{
  "id": "dev",
  "name": "Local Dev",
  "stage": "dev",
  "enabled": true,
  "api": {
    "url": "http://127.0.0.1:4096"
  },
  "management": {
    "mode": "stack",
        "stackScript": "/opt/opencode/opencode-stack.sh",
    "statusFormat": "json"
  },
  "policy": {
    "requiresConfirmation": false
  }
}
```

### Staging Server (Remote SSH Stack)
A staging environment hosted on a remote virtual machine.

```json
{
  "id": "staging",
  "name": "Staging Env",
  "stage": "staging",
  "enabled": true,
  "api": {
    "url": "https://staging-api.example.com",
    "username": "opencode-operator",
    "passwordEnv": "OPENCODE_STAGING_PASSWORD"
  },
  "management": {
    "mode": "stack",
    "sshAlias": "staging-vm",
    "stackScript": "/opt/opencode/opencode-stack.sh",
    "statusFormat": "json"
  },
  "policy": {
    "requiresConfirmation": true,
    "protectedActions": ["stop", "restart", "service"]
  }
}
```

### Production Server (High Security Remote Stack)
A high-security production server. Confirms prompts, stack stop/restart, and named-service commands.

```json
{
  "id": "prod",
  "name": "Production Stack",
  "stage": "prod",
  "enabled": true,
  "api": {
    "url": "https://prod-api.example.com",
    "username": "prod-operator",
    "passwordEnv": "OPENCODE_PROD_PASSWORD"
  },
  "management": {
    "mode": "stack",
    "sshAlias": "prod-bastion",
    "stackScript": "/opt/opencode/opencode-stack.sh",
    "statusFormat": "json"
  },
  "policy": {
    "requiresConfirmation": true,
    "protectedActions": ["prompt", "stop", "restart", "service"]
  }
}
```

---

## User Interaction and Scoped Routing

1. **Selection (`/servers`):** Run the `/servers` command in the **General** topic (or DM) to list and select the active server.
2. **Onboarding (`/server <alias>`):** Run `/server <alias>` to onboard a new server through the selected stack restore kit. The command accepts only the alias after `/server`; `restore` and `preview` are not subcommands.
3. **General Scope Inheritance:** When you switch the active server in General, all subsequent topics (created with `/new`) inherit that server connection.
4. **Session Locked Topics:** Once a topic is created, it is bound to the server configured at its creation. You cannot change a topic's target server after creation.
5. **Scoped Routing:** Projects, sessions, tasks, and event subscriptions are scoped to the server. If two servers have a project at `/srv/repos/app`, the bot routes commands and listens to SSE signals independently based on the thread's inherited server id.
6. **Confirmation Policy:** Production environments use `prompt`, `stop`, `restart`, and `service` as the default protected actions. Inline confirmation is currently registered for those four actions. Although the schema accepts `start`, `commands`, and `scheduledTask`, those actions do not currently have confirmation call sites.

## Remote Server Availability

Use `/server_del <ssh-alias>` to soft-disable a remote server. The command only
sets its `enabled` field to `false` in `servers.json`; it does not contact the
host, delete its configuration, or change the SSH alias. Disabled servers do
not appear in `/servers` and are not automatically re-enabled.

An enabled SSH-managed server that fails a lifecycle request is retried at most
five times. The waits before retries are 1, 2, 4, and 8 minutes. After the
fifth failure, the bot marks it temporarily unavailable in `settings.json`,
notifies the group's General topic, and blocks further lifecycle requests
without starting SSH.

The bot checks enabled unavailable remote servers once every four hours. A
successful status probe clears the temporary state and sends a recovery notice.
Run `/server <ssh-alias>` at any time to either enable the saved configuration
immediately or start onboarding again and replace the existing registry entry.

## Automated Server Onboarding

Use the CLI to run the main onboarding pipeline from the central bot host. It validates the SSH key path, runs the remote restore adapter at `/var/opt/opencode-stack-backup/bootstrap-restore.sh`, disables Telegram polling on the data-plane host, checks `opencode-stack.sh status --json`, and writes the generated server entry to `servers.json`.

```bash
opencode-telegram-group-topics-bot server add <ip> --key <absolute-key-path>
```

Optional fields:

```bash
opencode-telegram-group-topics-bot server add <ip> \
  --key <absolute-key-path> \
  --id prod-eu-1 \
  --name "Prod EU 1" \
  --remote-bot disable \
  --dry-run
```

`--remote-bot` controls Telegram polling on the remote host:

* `disable` writes `TELEGRAM_BOT_ENABLED="0"` on the remote server. This is the default for data-plane servers.
* `keep` leaves the remote Telegram bot settings unchanged.
* `new-token` keeps the remote bot enabled and writes `TELEGRAM_BOT_TOKEN="$<env>"`; pass the env name with `--remote-bot-token-env NEW_REMOTE_BOT_TOKEN`.

The onboarding flow also creates a managed SSH alias such as `opencode-203-0-113-10` in the SSH config of the user running the central bot. That same alias is written to `management.sshAlias`, so later `/status`, `/service`, `/opencode_start`, `/opencode_stop`, and `/opencode_restart` calls can use `ssh <sshAlias> <stackScript> ...`.

From Telegram, start the onboarding flow with:

```text
/server [alias]
```

- If `[alias]` already exists in `~/.ssh/config`, the bot immediately connects using the configured host and key without asking for them again.
- If the alias is not found, or if no argument is passed, the bot will ask for the alias/IP and SSH private key path step-by-step.
- Onboarding and restore output is streamed directly into the topic in real-time.

After onboarding, set the displayed `passwordEnv` variable in the central bot `.env` file and restart the central bot stack through `opencode-stack.sh restart`.

## Stack Status and Named-Service Control

For a stack-managed server without `management.sshAlias`, `/status` reads the local `opencode-stack.services.conf` and checks the enabled shell, Docker, and systemd services directly. For a server with `sshAlias`, `/status` executes:

```text
ssh <sshAlias> <stackScript> status --json
```

Whole-stack lifecycle commands and `/service` use the same selected server and configured `stackScript`. Examples:

```text
/service restart opencode-server
/service stop openchamber
/service start agentmemory
```

The accepted actions are `start`, `stop`, and `restart`. Service aliases are normalized by the target stack helper; canonical names include `opencode-server`, `openchamber`, `agentmemory`, `opencode-rewind`, `telegram-bot`, `cli-proxy-api`, and `cli-tg-bot`. Starting a service that is disabled in the target host's services file fails instead of silently changing stack composition.

## Remote Session Topics (`/remote_se`)

Run `/remote_se` from the origin forum's **General** topic after selecting a project and server. The wizard:

1. Accepts a target chat ID or a forwarded message from the target chat.
2. Verifies that the target is a forum-enabled supergroup and that the bot is its creator or an administrator with **Manage Topics**.
3. Records an explicit allowlist of Telegram user IDs.
4. Chooses whether OpenCode permission requests are approved in the origin General topic (`admin`) or in the remote session topic (`local`).
5. Creates the OpenCode session on the server selected in the origin scope, creates the target forum topic, and persists the server/project/session route in that topic binding.

Allowlisted remote users can interact only in their bound remote session topic. They may also run `/new` and `/status` in that remote forum's General topic. The central `TELEGRAM_ALLOWED_USER_ID` remains the administrator for all scopes. The administrator can run every command inside a remote session topic. The five General-only commands (`/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`) run against the origin General lane of that binding when invoked from a remote topic.

## Troubleshooting

* **getUpdates 409 Conflict:** Set `TELEGRAM_BOT_ENABLED="0"` in the remote host's `opencode-stack.services.conf`. Only one bot instance may poll Telegram at a time.
* **Basic Auth Fails:** Double check that the variable named in `passwordEnv` is set in the bot's local `.env` file (e.g. `OPENCODE_STAGING_PASSWORD=mysecret`).
* **SSH Host Key Verification Failed:** Verify that the bot's host machine user can connect to the SSH alias without password prompts. Run `ssh <sshAlias> echo success` to verify.
