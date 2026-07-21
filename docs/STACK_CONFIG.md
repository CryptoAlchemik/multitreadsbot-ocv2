# Stack Services Configuration Guide

This guide details how to configure stack services using `stack-services.json` and set up remote SSH aliases.

## Overview

The Telegram bot uses a local or remote supervisor to monitor applications. The services monitored under the `/status` command are defined in the `stack-services.json` configuration file rather than being hardcoded. The configuration is used by `checkStackServices()` for in-memory status and health aggregation. Application lifecycle start, stop, and restart commands are executed through the per-server `management` configuration pointing to the host's `opencode-stack.sh` shell script.

## Runtime Config Location

The stack services configuration file is named `stack-services.json`. The bot searches for this file based on its runtime mode:

* **Sources mode:** Located in the repository root folder (`./stack-services.json`).
* **Installed mode:** Located in the platform's standard application directory:
  * **macOS:** `~/Library/Application Support/opencode-telegram-group-topics-bot/stack-services.json`
  * **Windows:** `%APPDATA%\opencode-telegram-group-topics-bot\stack-services.json`
  * **Linux:** `~/.config/opencode-telegram-group-topics-bot/stack-services.json`
* **Custom mode:** Overridden by setting the `OPENCODE_TELEGRAM_HOME` environment variable, placing the configuration at `${OPENCODE_TELEGRAM_HOME}/stack-services.json`.

If the `stack-services.json` file is missing, the bot automatically falls back to default settings.

---

## Configuration Schema (`stack-services.json`)

Here is the exact schema supported by the configuration loader:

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

### Configuration Fields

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

## Process Status Shape (JSON)

When running `/var/opt/opencode-telegram-group-topics-bot/opencode-stack.sh status --json` or parsing remote statuses, the output is formatted as:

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
    Setting a service entry to `"enabled": false` in `stack-services.json` only disables status and health checking in `checkStackServices()`; it does not stop the actual Telegram bot process on the target host. To avoid Telegram `getUpdates` 409 conflict errors, remote polling must be disabled in the remote supervisor/deployment, and the local `stack-services.json` entry should also reflect that status with `"enabled": false`.
3. **Tunnel Mode is Inoperable:**
   The `tunnel` mode configuration type exists in code but is currently waitlist-only and not operational. Do not use it for live deployments. Use public authenticated TLS endpoints instead.
