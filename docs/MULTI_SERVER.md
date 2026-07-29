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
        "stackScript": "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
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

---

## Security Constraints

For security, observe these strict constraints:

1. **No SSH Private Keys in Configuration:** Never embed private keys, passwords, or credentials inside `servers.json`. Remote hosts are managed via standard SSH configurations. Define hosts and key pairs in `~/.ssh/config`.
2. **No Passwords or Tokens in JSON:** Use the `passwordEnv` field to specify which environment variable holds the password. Define the actual password in the bot's local `.env` file.
3. **Public APIs Require TLS and Authentication:** Any remote OpenCode instance must be served over HTTPS (TLS) with Basic Authentication enabled.
4. **Disable Remote Bot Polling:** When managing remote stacks, set `TELEGRAM_BOT_ENABLED="0"` in that host's `opencode-stack.services.conf` to avoid `getUpdates` 409 conflicts. The central control-plane bot will poll Telegram and communicate with the remote instance over its public HTTPS API.
5. **Tunnel Mode is Future/Waitlist Only:** The `tunnel` management mode is defined in type definitions but not supported in the current MVP. Avoid configuring it in production.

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
    "stackScript": "/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh",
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
2. **General Scope Inheritance:** When you switch the active server in General, all subsequent topics (created with `/new`) inherit that server connection.
3. **Session Locked Topics:** Once a topic is created, it is bound to the server configured at its creation. You cannot change a topic's target server after creation.
4. **Scoped Routing:** Projects, sessions, tasks, and event subscriptions are scoped to the server. If two servers have a project at `/srv/repos/app`, the bot routes commands and listens to SSE signals independently based on the thread's inherited server id.
5. **Confirmation Policy:** Production environments use `prompt`, `stop`, `restart`, and `service` as the default protected actions. Inline confirmation is currently registered for those four actions. Although the schema accepts `start`, `commands`, and `scheduledTask`, those actions do not currently have confirmation call sites.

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

Allowlisted remote users can interact only in their bound remote session topic. They may also run `/new` and `/status` in that remote forum's General topic. The central `TELEGRAM_ALLOWED_USER_ID` remains the administrator for all scopes.

## Troubleshooting

* **getUpdates 409 Conflict:** Set `TELEGRAM_BOT_ENABLED="0"` in the remote host's `opencode-stack.services.conf`. Only one bot instance may poll Telegram at a time.
* **Basic Auth Fails:** Double check that the variable named in `passwordEnv` is set in the bot's local `.env` file (e.g. `OPENCODE_STAGING_PASSWORD=mysecret`).
* **SSH Host Key Verification Failed:** Verify that the bot's host machine user can connect to the SSH alias without password prompts. Run `ssh <sshAlias> echo success` to verify.
