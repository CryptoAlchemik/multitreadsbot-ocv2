# Stack Services Configuration Guide

This guide explains how `opencode-stack.services.conf` defines local stack composition, how `/status` resolves local and remote services, and how whole-stack and named-service actions reach the correct host.

## Configuration Ownership

Two files have separate responsibilities:

* `servers.json` is the bot's server registry. It owns OpenCode API routing, credential environment-variable names, SSH aliases, target `opencode-stack.sh` paths, and confirmation policies.
* `opencode-stack.services.conf` is the service inventory on a stack host. It owns which local services are enabled and the commands, directories, ports, containers, systemd units, health endpoints, and version commands used for those services.

Do not duplicate local service inventory in `servers.json`. The removed `stack-services.json` format is no longer used.

## File Location

By default, both `opencode-stack.sh` and the TypeScript local status checker load `opencode-stack.services.conf` beside the configured stack script.

The host stack helper and its service inventory are maintained outside this bot repository:

```text
/var/opt/opencode-stack-scripts/opencode-stack.sh
/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf
```

Set `OPENCODE_STACK_SERVICES_CONFIG` to an absolute path when the inventory lives elsewhere:

```bash
OPENCODE_STACK_SERVICES_CONFIG=/etc/opencode-stack/services.conf \
  ./opencode-stack.sh status --json
```

For local `/status`, the bot derives the colocated path from `OPENCODE_STACK_SCRIPT` when that environment variable is set. Otherwise it uses `/var/opt/opencode-stack-scripts/opencode-stack.sh` as the script location. `OPENCODE_STACK_SERVICES_CONFIG` overrides both. Remote servers retain their explicit per-host `management.stackScript` paths.

## Example Inventory

The file uses shell-style `NAME=value` assignments:

```bash
OPENCODE_ENABLED="1"
OPENCODE_DIR="/var/opt/opencode"
OPENCODE_CMD="/usr/local/bin/opencode serve --port 4416 --hostname 0.0.0.0"
OPENCODE_VERSION_CMD="/usr/local/bin/opencode --version"

OPENCHAMBER_ENABLED="1"
OPENCHAMBER_PORT="3010"
OPENCHAMBER_VERSION_CMD="node -p \"require('/usr/local/lib/node_modules/@openchamber/web/package.json').version\""

AGENTMEMORY_ENABLED="1"
AGENTMEMORY_SYSTEMD_SERVICE="agentmemory.service"
AGENTMEMORY_VERSION_CMD="agentmemory --version"

TELEGRAM_BOT_ENABLED="1"
BOT_DIR="/var/opt/opencode-telegram-group-topics-bot"
TELEGRAM_BOT_VERSION_CMD="node -p \"require('/var/opt/opencode-telegram-group-topics-bot/package.json').version\""

CLI_PROXY_ENABLED="1"
CLI_PROXY_DIR="/var/opt/CLIProxyAPI"
CLI_PROXY_CONTAINER="cli-proxy-api"
CLI_PROXY_COMPOSE_FILE="$CLI_PROXY_DIR/docker-compose.yml"
CLI_PROXY_HEALTH_URL="http://127.0.0.1:8317/healthz"

REWIND_ENABLED="1"
REWIND_DIR="/root/.config/opencode"
REWIND_PORT="3838"
REWIND_MARKER="opencode-stack.opencode-rewind"
REWIND_CMD="npx opencode-rewind serve --host 127.0.0.1 --port $REWIND_PORT"
REWIND_VERSION_CMD="npx opencode-rewind --version"

CLI_TG_ENABLED="0"
CLI_TG_DIR="/var/opt/cli-tg-bot"
CLI_TG_CMD="python3 -u tg_bot.py"
```

The shell helper sources this file, so normal shell expansion applies when the helper runs. The TypeScript status loader reads the same file as assignments; keep enable flags, ports, container names, systemd unit names, health URLs, markers, and version commands as direct values that do not depend on shell-only control flow.

## Supported Services

| Canonical ID | Enable variable | Runtime type | Relevant settings |
|---|---|---|---|
| `opencode-server` | `OPENCODE_ENABLED` | shell | `OPENCODE_DIR`, `OPENCODE_CMD`, `OPENCODE_VERSION_CMD` |
| `openchamber` | `OPENCHAMBER_ENABLED` | shell | `OPENCHAMBER_PORT`, `OPENCHAMBER_CMD`, `OPENCHAMBER_VERSION_CMD` |
| `agentmemory` | `AGENTMEMORY_ENABLED` | systemd | `AGENTMEMORY_SYSTEMD_SERVICE`, `AGENTMEMORY_VERSION_CMD` |
| `telegram-bot` | `TELEGRAM_BOT_ENABLED` | shell | `BOT_DIR`, `BOT_CMD`, `TELEGRAM_BOT_VERSION_CMD` |
| `cli-proxy-api` | `CLI_PROXY_ENABLED` | Docker | `CLI_PROXY_DIR`, `CLI_PROXY_CONTAINER`, `CLI_PROXY_COMPOSE_FILE`, `CLI_PROXY_HEALTH_URL`, `CLI_PROXY_VERSION_CMD` |
| `opencode-rewind` | `REWIND_ENABLED` | shell | `REWIND_DIR`, `REWIND_PORT`, `REWIND_MARKER`, `REWIND_CMD`, `REWIND_VERSION_CMD` |
| `cli-tg-bot` | `CLI_TG_ENABLED` | shell | `CLI_TG_DIR`, `CLI_TG_CMD`, `CLI_TG_VERSION_CMD` |

Enable values accept `1` or `true` in the TypeScript loader. The shell helper expects `1` for managed composition. Use `0` consistently to disable a service.

Default enablement when a setting is omitted is:

* Enabled: OpenCode, OpenChamber, Telegram bot, CLI proxy.
* Disabled: agentmemory, opencode-rewind, cli-tg-bot.

The repository's supplied inventory explicitly enables agentmemory and opencode-rewind.

## Stack Environment and Precedence

On every invocation, including `status --json`, `opencode-stack.sh` first reads the file selected by `OPENCODE_STACK_ENV_FILE`. The default is `/etc/default/opencode-stack`.

Caller-provided environment values remain highest priority. The services inventory is then loaded for composition and service-specific values, and the helper derives defaults for anything still unset. In practical terms:

1. Caller environment values win.
2. `opencode-stack.services.conf` supplies stack composition and service-specific configuration.
3. `/etc/default/opencode-stack` (or `OPENCODE_STACK_ENV_FILE`) supplies protected/runtime environment values.
4. Helper defaults fill remaining values.

Keep credentials such as `OPENCODE_SERVER_PASSWORD` in the protected environment file or caller environment, not in the services inventory. The password has no built-in value and is required by `start` and `supervisor`. Status uses it for the authenticated OpenCode health check without printing it.

## Status Resolution

### Local Stack-Managed Server

When the selected `servers.json` entry uses `management.mode: "stack"` and has no `sshAlias`, `/status` runs the TypeScript local checker. It reads the enabled services from `opencode-stack.services.conf` and reports:

```json
[
  {
    "id": "opencode-server",
    "name": "opencode-server",
    "enabled": true,
    "running": true,
    "healthy": true,
    "version": "1.2.3"
  }
]
```

The checker determines shell state from pid files under `OPENCODE_STACK_STATE_DIR` (default `/run/opencode-stack`), Docker state with `docker inspect`, and systemd state with `systemctl is-active`. It runs configured HTTP health and version checks only for running services. Disabled services are omitted.

### Remote SSH Stack

When the selected server has an `sshAlias`, the bot executes the exact stack script configured for that server:

```text
ssh <sshAlias> <stackScript> status --json
```

Without an SSH alias, whole-stack management calls execute `<stackScript>` locally. The shell JSON shape includes `appName`, `stateDir`, the supervisor, and only enabled configured services. Shell-managed entries can also include a `pid`:

```json
{
  "appName": "opencode-stack",
  "stateDir": "/run/opencode-stack",
  "services": [
    {
      "id": "supervisor",
      "name": "supervisor",
      "enabled": true,
      "running": true,
      "healthy": null,
      "pid": 12345
    }
  ]
}
```

## Shell Helper Commands

Whole-stack commands:

```bash
./opencode-stack.sh start
./opencode-stack.sh stop
./opencode-stack.sh restart
./opencode-stack.sh status
./opencode-stack.sh status --json
./opencode-stack.sh supervisor
```

Named-service commands:

```bash
./opencode-stack.sh start-service opencode-server
./opencode-stack.sh stop-service openchamber
./opencode-stack.sh restart-service agentmemory
./opencode-stack.sh restart-service opencode-rewind
```

Short command aliases (`start-svc`, `stop-svc`, and `restart-svc`) are also accepted.

Stopping one service writes a pause marker so the supervisor does not immediately revive it. Starting it removes that marker. Starting a disabled service fails; edit the services inventory to change composition.

Accepted service names and aliases include:

| Canonical ID | Accepted aliases |
|---|---|
| `opencode-server` | `opencode`, `server` |
| `openchamber` | `chamber` |
| `agentmemory` | `memory`, `agent-memory` |
| `opencode-rewind` | `rewind` |
| `telegram-bot` | `bot`, `group-topics-bot` |
| `cli-proxy-api` | `cli-proxy`, `proxy` |
| `cli-tg-bot` | `cli-tg` |

## Telegram `/service` Command

The bot exposes the same named-service control through the currently selected server:

```text
/service start opencode-server
/service stop openchamber
/service restart cli-proxy-api
```

The command accepts only `start`, `stop`, and `restart`. For a remote stack it runs the selected server's configured `management.stackScript` through `management.sshAlias`; it never assumes a hardcoded remote path.

Production servers protect `service` actions by default. Add or remove `service` in `policy.protectedActions` to make the intended confirmation policy explicit.

## Remote Host Setup

Configure SSH for the operating-system user running the central bot:

```text
Host staging-vm
    HostName staging-srv.example.com
    User opencode-operator
    IdentityFile ~/.ssh/id_ed25519
    StrictHostKeyChecking yes
```

Verify non-interactive access and the configured script path before using Telegram management commands:

```bash
ssh staging-vm /opt/opencode/opencode-stack.sh status --json
```

Never store private keys or passwords in `servers.json` or `opencode-stack.services.conf`.

On a remote data-plane host controlled by the central Telegram bot, set:

```bash
TELEGRAM_BOT_ENABLED="0"
```

This keeps the remote stack from starting a second Telegram polling process and prevents `getUpdates` 409 conflicts.

## Troubleshooting

* **A disabled service is missing from status:** This is expected. Both local status and shell JSON include only enabled inventory services.
* **A stopped service starts again:** Use `stop-service` rather than killing the process manually; the command creates the supervisor pause marker.
* **A service cannot be started:** Confirm its `*_ENABLED` value is `1` in the target host's services inventory.
* **Local `/status` reads the wrong file:** Set `OPENCODE_STACK_SERVICES_CONFIG` explicitly, or verify `OPENCODE_STACK_SCRIPT` points to the intended colocated helper.
* **Remote status uses the wrong helper:** Correct `management.stackScript` in that server's `servers.json` entry.
* **OpenCode health is false with authentication enabled:** Set `OPENCODE_SERVER_PASSWORD` in the caller environment or protected stack environment file.
