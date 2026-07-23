# Stack Services Configuration Guide

This guide details how to configure stack services for status checking, how stack status outputs are resolved on local vs. remote servers, and how to set up remote SSH aliases.

## Overview

The Telegram bot supports checking the status of running stack processes in two distinct ways:

* **Local / Default Server Status:** The bot runs local TypeScript logic via `checkStackServices()` (declared in `src/service/stack-status.ts`). This local checker reads the local `stack-services.json` file for dynamic configuration, runs process/container inspections, and returns service statuses containing `id`, `name`, `enabled`, `running`, `healthy`, and optional `disabledReason` (does **not** include `pid` values).
* **Remote / Non-Default Server Status:** The bot executes the shell command `opencode-stack.sh status --json` on the remote host (optionally over SSH via standard aliases). The remote shell helper contains a hardcoded list of services and outputs raw execution details, including `pid` parameters for active shell processes. The remote shell helper does **not** read `stack-services.json`.

Editing the local `stack-services.json` only influences the local status checking logic and has no effect on the hardcoded shell output of `opencode-stack.sh` on remote servers.

## Shell Helper Environment (`opencode-stack.sh`)

On every invocation, including direct `status --json` calls, `opencode-stack.sh` sources the readable file selected by `OPENCODE_STACK_ENV_FILE`. The default path is `/etc/default/opencode-stack`.

Configuration precedence is:

1. Values supplied in the caller's environment.
2. Values sourced from `OPENCODE_STACK_ENV_FILE`.
3. Defaults derived by `opencode-stack.sh`.

Caller values are preserved for all configurable stack variables. In particular, `LOG_DIR` and `STATE_DIR` can be overridden by either the caller or the stack env file. `OPENCODE_SERVER_PASSWORD` has no built-in literal and defaults to empty; set it in the caller environment or the protected stack env file when authentication is required. Status output never includes the credential, but the shell helper uses it for the OpenCode health check.

Example using a custom file:

```bash
OPENCODE_STACK_ENV_FILE=/path/to/stack.env ./opencode-stack.sh status --json
```

## Runtime Config Location (Local Only)

The local stack services configuration file is named `stack-services.json`. The bot searches for this file based on its runtime mode:

* **Sources mode:** Located in the repository root folder (`./stack-services.json`).
* **Installed mode:** Located in the platform's standard application directory:
  * **macOS:** `~/Library/Application Support/opencode-telegram-group-topics-bot/stack-services.json`
  * **Windows:** `%APPDATA%\opencode-telegram-group-topics-bot\stack-services.json`
  * **Linux:** `~/.config/opencode-telegram-group-topics-bot/stack-services.json`
* **Custom mode:** Overridden by setting the `OPENCODE_TELEGRAM_HOME` environment variable, placing the configuration at `${OPENCODE_TELEGRAM_HOME}/stack-services.json`.

If the `stack-services.json` file is missing, the local checker automatically falls back to default settings.

---

## Local Configuration Schema (`stack-services.json`)

Here is the exact schema supported by the local configuration loader:

```json
{
  "appName": "opencode-stack",
  "stateDir": "/run/opencode-stack",
  "services": [
    {
      "id": "opencode-server",
      "name": "opencode-server",
      "enabled": true,
      "type": "shell",
      "marker": "opencode-stack.opencode-server",
      "health": {
        "type": "http",
        "url": "http://127.0.0.1:4416/healthz",
        "authUsername": "opencode",
        "authEnv": "OPENCODE_SERVER_PASSWORD"
      }
    },
    {
      "id": "telegram-bot",
      "name": "telegram-bot",
      "enabled": true,
      "type": "shell",
      "marker": "opencode-stack.telegram-bot"
    },
    {
      "id": "cli-proxy-api",
      "name": "cli-proxy-api",
      "enabled": true,
      "type": "docker",
      "dockerContainer": "cli-proxy-api",
      "health": {
        "type": "http",
        "url": "http://127.0.0.1:8317/healthz"
      }
    },
    {
      "id": "cli-tg-bot",
      "name": "cli-tg-bot",
      "enabled": false,
      "type": "shell",
      "marker": "opencode-stack.cli-tg-bot",
      "disabledReason": "external supervisor owns it"
    }
  ]
}
```

### Local Configuration Fields

| Field | Type | Description |
|---|---|---|
| `appName` | string | The application stack identifier. Defaults to `opencode-stack`. |
| `stateDir` | string | Directory containing pid/state files. Defaults to `/run/opencode-stack`. |
| `services` | array | List of service specifications. |
| `services[].id` | string | Unique service identifier. |
| `services[].name` | string | Human-friendly name displayed in status. |
| `services[].enabled` | boolean | Set to false to disable check and provide a reason. |
| `services[].type` | string | Process type: `shell` or `docker`. |
| `services[].marker` | string | Required for `shell` mode. The pid/marker name matched in the state directory. |
| `services[].dockerContainer` | string | Required for `docker` mode. Name of the Docker container. |
| `services[].health` | object | Optional. Health check details. |
| `services[].health.type` | string | Health check type (must be `http`). |
| `services[].health.url` | string | URL of the HTTP health endpoint. |
| `services[].health.authUsername`| string | Optional. Basic Auth username for health endpoint. |
| `services[].health.authEnv` | string | Optional. Environment variable name holding the auth password. |
| `services[].disabledReason` | string | Optional. Reason why the service is disabled. |

---

## Process Status Shape

Depending on how the server status is resolved, the JSON payloads differ:

### 1. Normalized Local TypeScript Checker Shape (no `pid`)
This is returned by the TypeScript engine when checking the local/default server:

```json
[
  {
    "id": "opencode-server",
    "name": "opencode-server",
    "enabled": true,
    "running": true,
    "healthy": true
  },
  {
    "id": "cli-tg-bot",
    "name": "cli-tg-bot",
    "enabled": false,
    "running": false,
    "healthy": null,
    "disabledReason": "external supervisor owns it"
  }
]
```

### 2. Raw Shell-Helper Shape (with `pid`)
This is returned by running `/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh status --json` locally or executing it on a remote server over SSH:

```json
{
  "appName": "opencode-stack",
  "stateDir": "/run/opencode-stack",
  "services": [
    {
      "id": "opencode-server",
      "name": "opencode-server",
      "enabled": true,
      "running": true,
      "healthy": true,
      "pid": 12345
    },
    {
      "id": "telegram-bot",
      "name": "telegram-bot",
      "enabled": true,
      "running": true,
      "healthy": null,
      "pid": 12347
    }
  ]
}
```

---

## SSH Alias Configuration (`~/.ssh/config`)

To manage remote stacks, the bot relies on the host's native SSH client configured in `~/.ssh/config`. Never hardcode SSH private keys or passwords in the bot configurations.

### Configuration Example (`~/.ssh/config`)

Add the remote servers to the ssh config for the user running the bot:

```text
# Staging Environment
Host staging-vm
    HostName staging-srv.example.com
    User opencode-operator
    IdentityFile ~/.ssh/id_ed25519
    Port 22
    StrictHostKeyChecking yes

# Production Environment
Host prod-bastion
    HostName prod-node.example.com
    User prod-operator
    IdentityFile ~/.ssh/id_ed25519_prod
    Port 2222
```

Ensure the key file permissions are correct (`chmod 600 ~/.ssh/id_ed25519`) and verify that passwordless login works from the command line:

```bash
ssh staging-vm echo success
```

---

## Security & Architecture Constraints

1. **Central Control-Plane vs. Remote Data-Plane:**
   The central Telegram bot acts as the control-plane, polling Telegram for new messages. The remote hosts act as the data-plane. The bot communicates with remote hosts in two ways:
   * **OpenCode API (SSE / Prompts):** Over public HTTPS (TLS) endpoints with Basic Authentication.
   * **Lifecycle Commands (Start / Stop / Status):** Over SSH execution of the stack helper.

2. **Disable Remote Bots:**
   To prevent Telegram `getUpdates` 409 conflict errors, remote Telegram polling must be disabled directly in the remote supervisor/deployment configurations (e.g. stopping or disabling the bot service unit on the remote VM). Configuring `enabled: false` on a service in the local `stack-services.json` config is optional bookkeeping for the local status checker only and has no effect on the remote process.

3. **Tunnel Mode is Inoperable:**
   The `tunnel` mode configuration type exists in code but is currently waitlist-only and not operational. Do not use it for live deployments. Use public authenticated TLS endpoints instead.
