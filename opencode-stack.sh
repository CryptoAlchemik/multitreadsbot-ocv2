#!/usr/bin/env bash
set -euo pipefail

APP_NAME="opencode-stack"
SCRIPT_PATH="$(readlink -f "$0")"
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd -P)"

CONFIGURABLE_VARIABLES=(
  OPENCODE_STACK_ENV_FILE
  OPENCODE_STACK_SERVICES_CONFIG
  OPENCODE_STACK_MARKER
  OPENCODE_SERVER_PASSWORD
  OPENCHAMBER_UI_PASSWORD
  OPENCODE_DIR
  OPENCODE_BIN
  OPENCODE_CMD
  OPENCHAMBER_NODE
  OPENCHAMBER_CLI
  OPENCHAMBER_PORT
  OPENCHAMBER_CMD
  BOT_DIR
  BOT_CMD
  CLI_PROXY_DIR
  CLI_PROXY_CONTAINER
  CLI_PROXY_COMPOSE_FILE
  CLI_PROXY_HEALTH_URL
  CLI_TG_DIR
  CLI_TG_CMD
  CLI_TG_ENABLED
  LOG_DIR
  STATE_DIR
  RESTART_LIMIT
  RESTART_WINDOW
  OPENCODE_ENABLED
  OPENCHAMBER_ENABLED
  AGENTMEMORY_ENABLED
  AGENTMEMORY_SYSTEMD_SERVICE
  TELEGRAM_BOT_ENABLED
  CLI_PROXY_ENABLED
  REWIND_ENABLED
  REWIND_DIR
  REWIND_PORT
  REWIND_MARKER
  REWIND_CMD
)
declare -A CALLER_VARIABLE_SET=()
declare -A CALLER_VARIABLE_VALUE=()

for variable_name in "${CONFIGURABLE_VARIABLES[@]}"; do
  if [[ -v $variable_name ]]; then
    CALLER_VARIABLE_SET["$variable_name"]=1
    CALLER_VARIABLE_VALUE["$variable_name"]="${!variable_name}"
  fi
done

OPENCODE_STACK_ENV_FILE="${OPENCODE_STACK_ENV_FILE:-/etc/default/${APP_NAME}}"
STACK_ENV_FILE="$OPENCODE_STACK_ENV_FILE"
if [[ -r "$STACK_ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$STACK_ENV_FILE"
fi

for variable_name in "${CONFIGURABLE_VARIABLES[@]}"; do
  if [[ -n "${CALLER_VARIABLE_SET[$variable_name]:-}" ]]; then
    printf -v "$variable_name" '%s' "${CALLER_VARIABLE_VALUE[$variable_name]}"
  fi
done
OPENCODE_STACK_ENV_FILE="$STACK_ENV_FILE"

OPENCODE_STACK_SERVICES_CONFIG="${OPENCODE_STACK_SERVICES_CONFIG:-$SCRIPT_DIR/opencode-stack.services.conf}"
STACK_SERVICES_CONFIG="$OPENCODE_STACK_SERVICES_CONFIG"
if [[ -r "$STACK_SERVICES_CONFIG" ]]; then
  # shellcheck disable=SC1090
  source "$STACK_SERVICES_CONFIG"
fi

export OPENCODE_SERVER_PASSWORD="${OPENCODE_SERVER_PASSWORD:-}"
export OPENCHAMBER_UI_PASSWORD="${OPENCHAMBER_UI_PASSWORD:-$OPENCODE_SERVER_PASSWORD}"
# The derived OpenChamber password must not reach the group bot: dotenv never overrides it.
OCV2_BOT_UNSET_ENV="${OCV2_BOT_UNSET_ENV:-OPENCODE_SERVER_PASSWORD OPENCHAMBER_UI_PASSWORD}"

OPENCODE_DIR="${OPENCODE_DIR:-/var/opt/opencode}"
OPENCODE_BIN="${OPENCODE_BIN:-/root/.nvm/versions/node/v24.15.0/bin/opencode}"
DEFAULT_OPENCODE_CMD="$OPENCODE_BIN serve --port 4416 --hostname 0.0.0.0"
OPENCODE_CMD="${OPENCODE_CMD:-$DEFAULT_OPENCODE_CMD}"

OPENCHAMBER_NODE="${OPENCHAMBER_NODE:-/root/.nvm/versions/node/v24.15.0/bin/node}"
OPENCHAMBER_CLI="${OPENCHAMBER_CLI:-/root/.nvm/versions/node/v24.15.0/lib/node_modules/@openchamber/web/bin/cli.js}"
OPENCHAMBER_PORT="${OPENCHAMBER_PORT:-3010}"
OPENCHAMBER_CMD="${OPENCHAMBER_CMD:-env OPENCODE_BINARY=$OPENCODE_BIN OPENCODE_HOST=http://127.0.0.1:4416 OPENCODE_SKIP_START=true $OPENCHAMBER_NODE $OPENCHAMBER_CLI serve --foreground --host 0.0.0.0 --port $OPENCHAMBER_PORT}"

BOT_DIR="${BOT_DIR:-/var/opt/opencode-telegram-group-topics-bot}"
BOT_CMD="${BOT_CMD:-env NODE_OPTIONS=--dns-result-order=ipv4first npm start}"

CLI_PROXY_DIR="${CLI_PROXY_DIR:-/var/opt/CLIProxyAPI}"
CLI_PROXY_CONTAINER="${CLI_PROXY_CONTAINER:-cli-proxy-api}"
CLI_PROXY_COMPOSE_FILE="${CLI_PROXY_COMPOSE_FILE:-$CLI_PROXY_DIR/docker-compose.yml}"
CLI_PROXY_HEALTH_URL="${CLI_PROXY_HEALTH_URL:-http://127.0.0.1:8317/healthz}"

CLI_TG_DIR="${CLI_TG_DIR:-/var/opt/cli-tg-bot}"
CLI_TG_CMD="${CLI_TG_CMD:-python3 -u tg_bot.py}"
CLI_TG_ENABLED="${CLI_TG_ENABLED:-0}"

OPENCODE_ENABLED="${OPENCODE_ENABLED:-1}"
OPENCHAMBER_ENABLED="${OPENCHAMBER_ENABLED:-1}"
AGENTMEMORY_ENABLED="${AGENTMEMORY_ENABLED:-0}"
AGENTMEMORY_SYSTEMD_SERVICE="${AGENTMEMORY_SYSTEMD_SERVICE:-agentmemory.service}"
TELEGRAM_BOT_ENABLED="${TELEGRAM_BOT_ENABLED:-1}"
CLI_PROXY_ENABLED="${CLI_PROXY_ENABLED:-1}"
REWIND_ENABLED="${REWIND_ENABLED:-0}"
REWIND_DIR="${REWIND_DIR:-/root/.config/opencode}"
REWIND_PORT="${REWIND_PORT:-3838}"
REWIND_MARKER="${REWIND_MARKER:-${APP_NAME}.opencode-rewind}"
REWIND_CMD="${REWIND_CMD:-npx opencode-rewind serve --host 127.0.0.1 --port $REWIND_PORT}"

# Deprecated single-bot entrypoint. Its features were moved into the group-topics bot.
# Keep this note for history, but do not start it from the stack anymore.
# OC_TG_SINGLE_DIR="/var/opt/oc-tg-single/opencode-telegram-bot"
# OC_TG_SINGLE_CMD="${OC_TG_SINGLE_CMD:-/root/.nvm/versions/node/v24.15.0/bin/node dist/cli.js start}"

LOG_DIR="${LOG_DIR:-/var/log/${APP_NAME}}"
STATE_DIR="${STATE_DIR:-/run/${APP_NAME}}"

SUPERVISOR_MARKER="${APP_NAME}.supervisor"
SERVER_MARKER="${APP_NAME}.opencode-server"
BOT_MARKER="${APP_NAME}.telegram-bot"
CLI_PROXY_MARKER="${APP_NAME}.cli-proxy-api"
CLI_TG_MARKER="${APP_NAME}.cli-tg-bot"
OPENCHAMBER_MARKER="${APP_NAME}.openchamber"
REWIND_MARKER="${REWIND_MARKER:-${APP_NAME}.opencode-rewind}"
LEGACY_BOT_OCSINGLE_MARKER="${APP_NAME}.telegram-bot-ocsingle"

RESTART_LIMIT="${RESTART_LIMIT:-5}"
RESTART_WINDOW="${RESTART_WINDOW:-60}"

STACK_PROCESS_SERVICES="${STACK_PROCESS_SERVICES:-}"
STACK_SYSTEMD_SERVICES="${STACK_SYSTEMD_SERVICES:-}"

# The services config is loaded AFTER the env file and the caller snapshot, so
# opencode-stack.services.conf is the single source of truth for service
# variables (BOT_DIR, BOT_CMD, OPENCODE_CMD, ...). Do NOT re-apply caller
# variables here: a stale variable exported in an interactive shell (or leaked
# through nohup env inheritance) would silently override the config and make
# the stack behave differently from what the config file declares.
OPENCODE_STACK_ENV_FILE="$STACK_ENV_FILE"
OPENCODE_STACK_SERVICES_CONFIG="$STACK_SERVICES_CONFIG"
unset CALLER_VARIABLE_SET CALLER_VARIABLE_VALUE CONFIGURABLE_VARIABLES STACK_ENV_FILE STACK_SERVICES_CONFIG variable_name

usage() {
  cat <<EOF
Usage: $0 [start|stop|restart|status|supervisor|install-systemd]
       $0 [start-service|stop-service|restart-service] <service>

Environment:
  OPENCODE_STACK_ENV_FILE    default: /etc/default/opencode-stack
  OPENCODE_STACK_SERVICES_CONFIG default: $SCRIPT_DIR/opencode-stack.services.conf
  OPENCODE_SERVER_PASSWORD   required for start/supervisor
  OPENCODE_CMD               default: opencode serve --port 4416 --hostname 0.0.0.0
  OPENCHAMBER_CMD            default: openchamber serve --foreground --host 0.0.0.0 --port 3010
  BOT_CMD                    default: env NODE_OPTIONS=--dns-result-order=ipv4first npm start
  CLI_TG_CMD                 default: python3 -u tg_bot.py
  CLI_TG_ENABLED             default: 0 (external supervisor owns cli-tg-bot)
  STACK_PROCESS_SERVICES     optional space-separated ids of extra supervised processes
                             (<PREFIX>_ENABLED/DIR/CMD/NAME/ALIASES/VERSION_CMD/PORT/MARKER/UNSET_ENV)
                             UNSET_ENV: space-separated env vars removed from the child
                             (e.g. OCV2_BOT_UNSET_ENV="OPENCODE_SERVER_PASSWORD")
  STACK_SYSTEMD_SERVICES     optional space-separated ids of extra systemd-owned services
                             (<PREFIX>_UNIT/NAME/ALIASES/VERSION_CMD/PORT/ENABLED, default enabled);
                             only status and *-service actions touch them
EOF
}

log() {
  local level="$1" msg="$2"
  printf '{"ts":"%s","level":"%s","app":"%s","msg":"%s"}\n' \
    "$(date -Is)" "$level" "$APP_NAME" "$msg"
}

ensure_dirs() {
  mkdir -p "$LOG_DIR" "$STATE_DIR"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    log ERROR "missing command: $1"
    exit 1
  }
}

require_password() {
  [[ -n "${OPENCODE_SERVER_PASSWORD:-}" ]] || {
    log ERROR "OPENCODE_SERVER_PASSWORD is required"
    exit 1
  }
}

pid_file() {
  local marker="$1"
  printf '%s/%s.pid\n' "$STATE_DIR" "$marker"
}

service_pause_file() {
  printf '%s/%s.paused\n' "$STATE_DIR" "$1"
}

pause_service() {
  touch "$(service_pause_file "$1")"
}

resume_service() {
  rm -f "$(service_pause_file "$1")"
}

service_paused() {
  [[ -f "$(service_pause_file "$1")" ]]
}

resume_enabled_services() {
  [[ "$CLI_PROXY_ENABLED" != "1" ]] || resume_service "cli-proxy-api"
  [[ "$OPENCODE_ENABLED" != "1" ]] || resume_service "opencode-server"
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || resume_service "openchamber"
  [[ "$AGENTMEMORY_ENABLED" != "1" ]] || resume_service "agentmemory"
  [[ "$REWIND_ENABLED" != "1" ]] || resume_service "opencode-rewind"
  [[ "$TELEGRAM_BOT_ENABLED" != "1" ]] || resume_service "telegram-bot"
  [[ "$CLI_TG_ENABLED" != "1" ]] || resume_service "cli-tg-bot"
  local id
  for id in "${GENERIC_PROC_IDS[@]}"; do
    ! generic_enabled "$id" || resume_service "$id"
  done
}

pid_marker() {
  local marker="$1" pidfile pid
  pidfile="$(pid_file "$marker")"

  if [[ -r "$pidfile" ]]; then
    pid="$(<"$pidfile")"
    if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
      printf '%s\n' "$pid"
      return 0
    fi
    rm -f "$pidfile"
  fi

  return 1
}

is_running() {
  [[ -n "$(pid_marker "$1")" ]]
}

kill_process_tree() {
  local pid="$1" sig="$2"
  local children
  children=$(pgrep -P "$pid") || true
  for child in $children; do
    kill_process_tree "$child" "$sig"
  done
  kill -"$sig" "$pid" 2>/dev/null || true
}

stop_marker() {
  local marker="$1" pid pidfile
  pidfile="$(pid_file "$marker")"
  pid="$(pid_marker "$marker")" || true

  if [[ -z "$pid" ]]; then
    rm -f "$pidfile" 2>/dev/null || true
    return 0
  fi

  kill_process_tree "$pid" TERM
  for _ in {1..20}; do
    sleep 1
    if [[ -z "$(pid_marker "$marker")" ]]; then
      rm -f "$pidfile" 2>/dev/null || true
      return 0
    fi
  done

  kill_process_tree "$pid" KILL
  rm -f "$pidfile" 2>/dev/null || true
}

trim_restarts() {
  local -n arr="$1"
  local now="$2"
  local kept=()

  for ts in "${arr[@]:-}"; do
    (( now - ts <= RESTART_WINDOW )) && kept+=("$ts")
  done

  arr=("${kept[@]}")
}

can_restart() {
  local -n arr="$1"
  local now
  now="$(date +%s)"

  trim_restarts "$1" "$now"

  if (( ${#arr[@]} >= RESTART_LIMIT )); then
    return 1
  fi

  arr+=("$now")
  return 0
}

http_ok() {
  local url="$1"
  curl -fsS --max-time 5 "$url" >/dev/null 2>&1
}

http_ok_auth() {
  local url="$1"
  curl -fsS --max-time 5 -u "opencode:${OPENCODE_SERVER_PASSWORD}" "$url" >/dev/null 2>&1
}

wait_for_http() {
  local url="$1" label="$2" max_retries="${3:-40}" retry_delay="${4:-1}" log_hint="${5:-}"
  local count=0

  while true; do
    if http_ok "$url"; then
      log INFO "$label is up"
      return 0
    fi

    ((count++))
    if [ "$count" -ge "$max_retries" ]; then
      if [[ -n "$log_hint" ]]; then
        log ERROR "$label did not start in time. Check logs: $log_hint"
      else
        log ERROR "$label did not start in time"
      fi
      return 1
    fi

    sleep "$retry_delay"
  done
}

wait_for_http_auth() {
  local url="$1" label="$2" max_retries="${3:-40}" retry_delay="${4:-1}" log_hint="${5:-}"
  local count=0

  while true; do
    if http_ok_auth "$url"; then
      log INFO "$label is up"
      return 0
    fi

    ((count++))
    if [ "$count" -ge "$max_retries" ]; then
      if [[ -n "$log_hint" ]]; then
        log ERROR "$label did not start in time. Check logs: $log_hint"
      else
        log ERROR "$label did not start in time"
      fi
      return 1
    fi

    sleep "$retry_delay"
  done
}

port_listening() {
  local port="$1"
  ss -ltn 2>/dev/null | grep -qE "(^|:)${port}[[:space:]]"
}

kill_stale_port() {
  local port="$1"
  ss -K state listening sport = :"$port" >/dev/null 2>&1 || true
}

wait_for_port() {
  local port="$1" label="$2" max_retries="${3:-40}" retry_delay="${4:-1}" log_hint="${5:-}"
  local count=0

  while true; do
    if port_listening "$port"; then
      log INFO "$label is up"
      return 0
    fi

    ((count++))
    if [ "$count" -ge "$max_retries" ]; then
      if [[ -n "$log_hint" ]]; then
        log ERROR "$label did not start in time. Check logs: $log_hint"
      else
        log ERROR "$label did not start in time"
      fi
      return 1
    fi

    sleep "$retry_delay"
  done
}

wait_for_marker() {
  local marker="$1" label="$2" max_retries="${3:-40}" retry_delay="${4:-1}"
  local count=0

  while true; do
    if is_running "$marker"; then
      log INFO "$label is up"
      return 0
    fi

    ((++count))
    if [ "$count" -ge "$max_retries" ]; then
      log ERROR "$label did not start in time"
      return 1
    fi

    sleep "$retry_delay"
  done
}

telegram_api_edit_message() {
  local text="$1"
  local token="${TELEGRAM_BOT_TOKEN:-}"
  local chat_id="${TELEGRAM_NOTIFY_CHAT_ID:-}"
  local message_id="${TELEGRAM_NOTIFY_MESSAGE_ID:-}"

  [[ -n "$token" && -n "$chat_id" && -n "$message_id" ]] || return 0

  # Pass the URL via stdin config so the bot token never appears in the process list.
  printf 'url = "https://api.telegram.org/bot%s/editMessageText"\n' "$token" |
    curl -fsS --max-time 10 -K - \
      --data-urlencode "chat_id=${chat_id}" \
      --data-urlencode "message_id=${message_id}" \
      --data-urlencode "text=${text}" \
      >/dev/null 2>&1 || log WARN "telegram restart notification failed"
}

start_shell_service() {
  local name="$1" marker="$2" dir="$3" cmd="$4" logfile="$5" unset_env="${6:-}"
  local var
  local -a unset_args=() pass_args=()

  if is_running "$marker"; then
    log INFO "$name already running"
    return 0
  fi

  # Empty or excluded password variables are removed, not exported as "":
  # an empty value would override the child's own .env (dotenv never overrides).
  for var in OPENCODE_SERVER_PASSWORD OPENCHAMBER_UI_PASSWORD; do
    if [[ -n "${!var:-}" && " $unset_env " != *" $var "* ]]; then
      pass_args+=("$var=${!var}")
    else
      unset_args+=(-u "$var")
    fi
  done

  log INFO "starting $name"

  (
    cd "$dir"
    exec env \
      "${unset_args[@]}" \
      OPENCODE_STACK_MARKER="$marker" \
      OPENCODE_STACK_SERVICES_CONFIG="$OPENCODE_STACK_SERVICES_CONFIG" \
      "${pass_args[@]}" \
      bash -lc "exec $cmd"
  ) >>"$logfile" 2>&1 &

  printf '%s\n' "$!" >"$(pid_file "$marker")"
  log INFO "$name started"
}

restart_shell_service() {
  local name="$1" marker="$2" dir="$3" cmd="$4" logfile="$5"

  log WARN "$name health check failed, restarting"
  stop_marker "$marker"
  start_shell_service "$name" "$marker" "$dir" "$cmd" "$logfile"
}

docker_container_exists() {
  docker inspect "$1" >/dev/null 2>&1
}

docker_container_running() {
  docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null | grep -qx true
}

ensure_cli_proxy_api() {
  require_cmd docker

  if docker_container_running "$CLI_PROXY_CONTAINER"; then
    if http_ok "$CLI_PROXY_HEALTH_URL"; then
      log INFO "cli-proxy-api already running"
      return 0
    fi
    restart_docker_service
    return 0
  fi

  if docker_container_exists "$CLI_PROXY_CONTAINER"; then
    log INFO "starting cli-proxy-api container"
    docker start "$CLI_PROXY_CONTAINER" >>"$LOG_DIR/cli-proxy-api.log" 2>&1
  else
    log INFO "starting cli-proxy-api via compose"
    (
      cd "$CLI_PROXY_DIR"
      docker compose -f "$CLI_PROXY_COMPOSE_FILE" up -d cli-proxy-api
    ) >>"$LOG_DIR/cli-proxy-api.log" 2>&1
  fi

  wait_for_http "$CLI_PROXY_HEALTH_URL" "cli-proxy-api" 60 1 "$LOG_DIR/cli-proxy-api.log" || return 1
}

restart_docker_service() {
  log WARN "cli-proxy-api health check failed, restarting"
  docker restart "$CLI_PROXY_CONTAINER" >>"$LOG_DIR/cli-proxy-api.log" 2>&1
  wait_for_http "$CLI_PROXY_HEALTH_URL" "cli-proxy-api" 60 1 "$LOG_DIR/cli-proxy-api.log" || return 1
}

ensure_opencode_server() {
  require_cmd curl
  require_cmd ss

  if is_running "$SERVER_MARKER" && port_listening 4416; then
    log INFO "opencode server already running"
    return 0
  fi

  # Free the port from any lingering processes or stale listeners.
  local port_pid
  port_pid=$(lsof -t -i :4416) || true
  if [[ -n "$port_pid" ]]; then
    log WARN "Port 4416 is occupied by PID(s): $port_pid. Killing it..."
    kill -15 $port_pid 2>/dev/null || true
    sleep 1
    kill -9 $port_pid 2>/dev/null || true
  elif port_listening 4416; then
    log WARN "Port 4416 has a stale listener. Clearing it..."
    kill_stale_port 4416
  fi

  if is_running "$SERVER_MARKER"; then
    restart_shell_service       "opencode server"       "$SERVER_MARKER"       "$OPENCODE_DIR"       "$OPENCODE_CMD"       "$LOG_DIR/opencode-server.log"
  else
    start_shell_service       "opencode server"       "$SERVER_MARKER"       "$OPENCODE_DIR"       "$OPENCODE_CMD"       "$LOG_DIR/opencode-server.log"
  fi

  wait_for_port 4416 "opencode server" 180 1 "$LOG_DIR/opencode-server.log" || return 1
}

ensure_openchamber() {
  require_cmd curl
  require_cmd ss

  if is_running "$OPENCHAMBER_MARKER" && port_listening "$OPENCHAMBER_PORT"; then
    log INFO "openchamber already running"
    return 0
  fi

  # If the pidfile is stale but the port is still occupied, clear the orphan
  # listener so the supervisor can start a fresh OpenChamber instance.
  if port_listening "$OPENCHAMBER_PORT"; then
    local port_pid
    port_pid=$(lsof -t -i :"$OPENCHAMBER_PORT") || true

    if [[ -n "$port_pid" ]]; then
      log WARN "Port $OPENCHAMBER_PORT is occupied by PID(s): $port_pid. Killing it..."
      kill -15 $port_pid 2>/dev/null || true
      sleep 1
      kill -9 $port_pid 2>/dev/null || true
    else
      log WARN "Port $OPENCHAMBER_PORT has a stale listener. Clearing it..."
      kill_stale_port "$OPENCHAMBER_PORT"
    fi
  fi

  if is_running "$OPENCHAMBER_MARKER"; then
    restart_shell_service "openchamber" "$OPENCHAMBER_MARKER" "/root" "$OPENCHAMBER_CMD" "$LOG_DIR/openchamber.log"
  else
    start_shell_service "openchamber" "$OPENCHAMBER_MARKER" "/root" "$OPENCHAMBER_CMD" "$LOG_DIR/openchamber.log"
  fi

  wait_for_port "$OPENCHAMBER_PORT" "openchamber" 120 1 "$LOG_DIR/openchamber.log" || return 1
  wait_for_http "http://127.0.0.1:${OPENCHAMBER_PORT}/health" "openchamber" 120 1 "$LOG_DIR/openchamber.log" || return 1
}

ensure_group_topics_bot() {
  require_cmd bash
  kill_stale_group_topics_bot
  start_shell_service \
    "telegram bot (group-topics)" \
    "$BOT_MARKER" \
    "$BOT_DIR" \
    "$BOT_CMD" \
    "$LOG_DIR/telegram-bot.log"
}

kill_stale_group_topics_bot() {
  local marker_pid pid cwd
  marker_pid="$(pid_marker "$BOT_MARKER" 2>/dev/null || true)"

  for pid in $(pgrep -f "node dist/index.js" 2>/dev/null || true); do
    [[ "$pid" != "$$" ]] || continue
    [[ -z "$marker_pid" || "$pid" != "$marker_pid" ]] || continue

    cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
    [[ "$cwd" == "$BOT_DIR" ]] || continue

    log WARN "stopping stale telegram bot process: $pid"
    kill_process_tree "$pid" TERM
  done
}

ensure_cli_tg_bot() {
  require_cmd python3
  start_shell_service \
    "telegram bot (cli-tg-bot)" \
    "$CLI_TG_MARKER" \
    "$CLI_TG_DIR" \
    "$CLI_TG_CMD" \
    "$LOG_DIR/cli-tg-bot.log"
}

ensure_rewind() {
  require_cmd ss
  if is_running "$REWIND_MARKER" && port_listening "$REWIND_PORT"; then
    return 0
  fi
  start_shell_service "opencode-rewind" "$REWIND_MARKER" "$REWIND_DIR" "$REWIND_CMD" "$LOG_DIR/opencode-rewind.log"
  wait_for_port "$REWIND_PORT" "opencode-rewind" 120 1 "$LOG_DIR/opencode-rewind.log"
}

systemd_service_active() {
  systemctl is-active --quiet "$1"
}

ensure_agentmemory() {
  require_cmd systemctl
  if systemd_service_active "$AGENTMEMORY_SYSTEMD_SERVICE"; then
    return 0
  fi
  systemctl restart "$AGENTMEMORY_SYSTEMD_SERVICE" >>"$LOG_DIR/agentmemory.log" 2>&1
}

# Generic services declared in the services config (STACK_PROCESS_SERVICES,
# STACK_SYSTEMD_SERVICES). PREFIX is the upper-cased id with '-' replaced by '_'.
# Variables: <PREFIX>_{ENABLED,NAME,ALIASES,VERSION_CMD,PORT} plus DIR,CMD,MARKER
# for process services and UNIT for systemd services.
declare -A GENERIC_KIND=() GENERIC_PREFIX=() GENERIC_ENABLED=()
GENERIC_IDS=()
GENERIC_PROC_IDS=()
GENERIC_SYSTEMD_IDS=()

register_generic_services() {
  local kind list entry id prefix key
  local -a entries
  local -A seen=()
  # Built-in services with an enable flag are taken over by a generic id of the
  # same name (see below). The supervisor has no flag, so it cannot be shared.
  local reserved=" supervisor "
  for kind in proc systemd; do
    if [[ "$kind" == proc ]]; then list="$STACK_PROCESS_SERVICES"; else list="$STACK_SYSTEMD_SERVICES"; fi
    read -ra entries <<<"${list//,/ }"
    for entry in "${entries[@]}"; do
      id="$entry"
      key="${id,,}"
      prefix="${id^^}"
      prefix="${prefix//-/_}"
      if [[ ! "$id" =~ ^[A-Za-z][A-Za-z0-9-]*$ || -n "${seen[$key]:-}" || "$reserved" == *" $key "* ]]; then
        log WARN "ignoring invalid, reserved or duplicate generic service entry: $entry" >&2
        continue
      fi
      seen["$key"]=1
      GENERIC_KIND["$id"]="$kind"
      GENERIC_PREFIX["$id"]="$prefix"
      GENERIC_IDS+=("$id")
      # A generic id may share its <PREFIX>_ENABLED flag with a built-in service
      # (agentmemory, telegram-bot, ...). The generic definition takes over:
      # snapshot the flag, then switch the built-in off.
      local flag="${prefix}_ENABLED" default=0
      [[ "$kind" != systemd ]] || default=1
      GENERIC_ENABLED["$id"]="${!flag:-$default}"
      case "$flag" in
        OPENCODE_ENABLED|OPENCHAMBER_ENABLED|AGENTMEMORY_ENABLED|TELEGRAM_BOT_ENABLED|CLI_PROXY_ENABLED|REWIND_ENABLED|CLI_TG_ENABLED)
          printf -v "$flag" '%s' 0 ;;
      esac
      if [[ "$kind" == proc ]]; then GENERIC_PROC_IDS+=("$id"); else GENERIC_SYSTEMD_IDS+=("$id"); fi
    done
  done
}

generic_known() {
  [[ -n "${1:-}" && -n "${GENERIC_KIND[$1]:-}" ]]
}

generic_var() {
  local var="${GENERIC_PREFIX[$1]}_$2"
  printf '%s' "${!var:-}"
}

generic_enabled() {
  [[ "${GENERIC_ENABLED[$1]:-0}" == "1" ]]
}

generic_name() {
  local value
  value="$(generic_var "$1" NAME)"
  printf '%s' "${value:-$1}"
}

generic_marker() {
  local value
  value="$(generic_var "$1" MARKER)"
  printf '%s' "${value:-${APP_NAME}.$1}"
}

generic_unit() {
  local value
  value="$(generic_var "$1" UNIT)"
  printf '%s' "${value:-$1.service}"
}

generic_resolve() {
  local query="${1:-}" id aliases candidate
  [[ -n "$query" ]] || return 1
  for id in "${GENERIC_IDS[@]}"; do
    if [[ "$query" == "$id" ]]; then
      printf '%s\n' "$id"
      return 0
    fi
    aliases="$(generic_var "$id" ALIASES)"
    for candidate in ${aliases//,/ }; do
      if [[ "$query" == "$candidate" ]]; then
        printf '%s\n' "$id"
        return 0
      fi
    done
  done
  return 1
}

ensure_generic_process() {
  local id="$1" cmd dir unset_env
  cmd="$(generic_var "$id" CMD)"
  dir="$(generic_var "$id" DIR)"
  unset_env="$(generic_var "$id" UNSET_ENV)"
  [[ -n "$cmd" ]] || {
    log ERROR "${GENERIC_PREFIX[$id]}_CMD is not set for $id" >&2
    return 1
  }
  start_shell_service "$(generic_name "$id")" "$(generic_marker "$id")" "${dir:-/}" "$cmd" "$LOG_DIR/${id}.log" "$unset_env"
}

start_generic_service() {
  local id="$1"
  generic_enabled "$id" || {
    echo "$id is disabled in stack config" >&2
    return 1
  }
  if [[ "${GENERIC_KIND[$id]}" == systemd ]]; then
    systemctl start "$(generic_unit "$id")"
    return 0
  fi
  resume_service "$id"
  ensure_generic_process "$id"
}

stop_generic_service() {
  local id="$1"
  if [[ "${GENERIC_KIND[$id]}" == systemd ]]; then
    systemctl stop "$(generic_unit "$id")"
    return 0
  fi
  pause_service "$id"
  stop_marker "$(generic_marker "$id")"
}

restart_generic_service() {
  local id="$1"
  generic_enabled "$id" || {
    echo "$id is disabled in stack config" >&2
    return 1
  }
  if [[ "${GENERIC_KIND[$id]}" == systemd ]]; then
    systemctl restart "$(generic_unit "$id")"
    return 0
  fi
  restart_service_detached "$id"
}

# Detached: the caller may be the service being restarted (e.g. a bot).
restart_service_detached() {
  local id="$1"
  setsid nohup env \
    OPENCODE_STACK_SERVICES_CONFIG="$OPENCODE_STACK_SERVICES_CONFIG" \
    STATE_DIR="$STATE_DIR" \
    LOG_DIR="$LOG_DIR" \
    "$SCRIPT_PATH" restart-service-worker "$id" \
    >>"$LOG_DIR/service-restart.log" 2>&1 </dev/null &
  echo "$id restart scheduled (detached)"
}

# Version probes run concurrently (one background job per service) and write
# their result to $VERSION_PROBE_DIR/<key>, so a slow *_VERSION_CMD costs at most
# VERSION_PROBE_TIMEOUT seconds in total and stays inside the bot's status budget.
VERSION_PROBE_TIMEOUT="${VERSION_PROBE_TIMEOUT:-2}"
VERSION_PROBE_DIR=""

clean_version() {
  local value
  value="$(printf '%s' "$1" | LC_ALL=C tr -cd '\040-\176')"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%.64s' "$value"
}

# Login shells are avoided (bash -c, not -lc) so profile banners are not captured.
version_probe_start() {
  local key="$1" cmd="${2:-}" dir="${3:-}"
  [[ -n "$VERSION_PROBE_DIR" ]] || return 0
  (
    local raw="$VERSION_PROBE_DIR/$key.raw" out=""
    if [[ -n "$cmd" ]]; then
      { cd "${dir:-/}" 2>/dev/null || true; timeout -k 1 "$VERSION_PROBE_TIMEOUT" bash -c "$cmd" </dev/null >"$raw" 2>/dev/null; } || true
      out="$(head -c 512 "$raw" 2>/dev/null | head -n1)" || true
    fi
    out="$(clean_version "$out")"
    if [[ -z "$out" && -n "$dir" && -r "$dir/package.json" ]]; then
      out="$(sed -n 's/^\(  \|\t\)"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\2/p' "$dir/package.json" | head -n1)" || true
      out="$(clean_version "$out")"
    fi
    printf '%s' "$out" >"$VERSION_PROBE_DIR/$key"
  ) &
}

version_probes_start_all() {
  [[ "$OPENCODE_ENABLED" != "1" ]] || version_probe_start opencode-server "${OPENCODE_VERSION_CMD:-}" "$OPENCODE_DIR"
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || version_probe_start openchamber "${OPENCHAMBER_VERSION_CMD:-}" ""
  [[ "$AGENTMEMORY_ENABLED" != "1" ]] || version_probe_start agentmemory "${AGENTMEMORY_VERSION_CMD:-}" ""
  [[ "$CLI_PROXY_ENABLED" != "1" ]] || version_probe_start cli-proxy-api "${CLI_PROXY_VERSION_CMD:-}" "$CLI_PROXY_DIR"
  [[ "$REWIND_ENABLED" != "1" ]] || version_probe_start opencode-rewind "${REWIND_VERSION_CMD:-}" "$REWIND_DIR"
  [[ "$TELEGRAM_BOT_ENABLED" != "1" ]] || version_probe_start telegram-bot "${TELEGRAM_BOT_VERSION_CMD:-}" "$BOT_DIR"
  [[ "$CLI_TG_ENABLED" != "1" ]] || version_probe_start cli-tg-bot "${CLI_TG_VERSION_CMD:-}" "$CLI_TG_DIR"
  local id
  for id in "${GENERIC_IDS[@]}"; do
    if generic_enabled "$id"; then
      version_probe_start "generic-$id" "$(generic_var "$id" VERSION_CMD)" "$(generic_var "$id" DIR)"
    fi
  done
  return 0
}

service_version_json() {
  local key="$1" out=""
  if [[ -n "$VERSION_PROBE_DIR" && -r "$VERSION_PROBE_DIR/$key" ]]; then
    out="$(cat "$VERSION_PROBE_DIR/$key")"
  fi
  if [[ -n "$out" ]]; then
    printf '"%s"' "$(json_escape "$out")"
  else
    printf 'null'
  fi
}

status_generic_json() {
  local id="$1" kind running="false" healthy="null" pid="" port extra=""
  local version_key="generic-$id"
  kind="${GENERIC_KIND[$id]}"
  port="$(generic_var "$id" PORT)"
  if [[ "$kind" == systemd ]]; then
    systemd_service_active "$(generic_unit "$id")" && running="true"
  else
    pid="$(pid_marker "$(generic_marker "$id")" 2>/dev/null || true)"
    [[ -z "$pid" ]] || running="true"
    extra=",\"pid\":${pid:-null}"
  fi
  if [[ -n "$port" && "$running" == "true" ]]; then
    if port_listening "$port"; then healthy="true"; else healthy="false"; fi
  fi
  printf '{"id":"%s","name":"%s","enabled":true,"running":%s,"healthy":%s%s,"version":%s}' \
    "$(json_escape "$id")" "$(json_escape "$(generic_name "$id")")" "$running" "$healthy" "$extra" \
    "$(service_version_json "$version_key")"
}

status_generic() {
  local id
  for id in "${GENERIC_PROC_IDS[@]}"; do
    generic_enabled "$id" || continue
    echo "$(generic_name "$id"):"
    echo "  $(pid_marker "$(generic_marker "$id")" >/dev/null 2>&1 && echo running || echo stopped)"
  done
  for id in "${GENERIC_SYSTEMD_IDS[@]}"; do
    generic_enabled "$id" || continue
    echo "$(generic_name "$id"):"
    echo "  $(systemd_service_active "$(generic_unit "$id")" && echo running || echo stopped)"
  done
}

normalize_service_name() {
  generic_resolve "${1:-}" && return 0
  case "${1:-}" in
    opencode|opencode-server|server) echo "opencode-server" ;;
    openchamber|chamber) echo "openchamber" ;;
    agentmemory|memory|agent-memory) echo "agentmemory" ;;
    rewind|opencode-rewind) echo "opencode-rewind" ;;
    bot|telegram-bot|group-topics-bot) echo "telegram-bot" ;;
    cli-proxy|cli-proxy-api|proxy) echo "cli-proxy-api" ;;
    cli-tg|cli-tg-bot) echo "cli-tg-bot" ;;
    *) return 1 ;;
  esac
}

ensure_service_enabled() {
  case "$1" in
    opencode-server) [[ "$OPENCODE_ENABLED" == "1" ]] ;;
    openchamber) [[ "$OPENCHAMBER_ENABLED" == "1" ]] ;;
    agentmemory) [[ "$AGENTMEMORY_ENABLED" == "1" ]] ;;
    opencode-rewind) [[ "$REWIND_ENABLED" == "1" ]] ;;
    telegram-bot) [[ "$TELEGRAM_BOT_ENABLED" == "1" ]] ;;
    cli-proxy-api) [[ "$CLI_PROXY_ENABLED" == "1" ]] ;;
    cli-tg-bot) [[ "$CLI_TG_ENABLED" == "1" ]] ;;
    *) return 1 ;;
  esac
}

start_named_service() {
  local service
  service="$(normalize_service_name "$1")" || return 2
  if generic_known "$service"; then
    start_generic_service "$service"
    return
  fi
  ensure_service_enabled "$service" || return 1
  resume_service "$service"
  case "$service" in
    opencode-server) ensure_opencode_server ;;
    openchamber) ensure_openchamber ;;
    agentmemory) ensure_agentmemory ;;
    opencode-rewind) ensure_rewind ;;
    telegram-bot) ensure_group_topics_bot ;;
    cli-proxy-api) ensure_cli_proxy_api ;;
    cli-tg-bot) ensure_cli_tg_bot ;;
  esac
}

stop_named_service() {
  local service
  service="$(normalize_service_name "$1")" || return 2
  if generic_known "$service"; then
    stop_generic_service "$service"
    return
  fi
  pause_service "$service"
  case "$service" in
    opencode-server) stop_marker "$SERVER_MARKER" ;;
    openchamber) stop_marker "$OPENCHAMBER_MARKER" ;;
    agentmemory) systemctl stop "$AGENTMEMORY_SYSTEMD_SERVICE" ;;
    opencode-rewind) stop_marker "$REWIND_MARKER" ;;
    telegram-bot) stop_marker "$BOT_MARKER" ;;
    cli-proxy-api) docker_container_exists "$CLI_PROXY_CONTAINER" && docker stop "$CLI_PROXY_CONTAINER" >/dev/null 2>&1 || true ;;
    cli-tg-bot) stop_marker "$CLI_TG_MARKER" ;;
  esac
}

restart_named_service() {
  local service
  service="$(normalize_service_name "$1")" || return 2
  if generic_known "$service"; then
    restart_generic_service "$service"
    return
  fi
  stop_named_service "$1"
  start_named_service "$1"
}

stop_child_services() {
  log INFO "stopping services"

  local stop_pids=() id

  stop_marker "$CLI_TG_MARKER" &
  stop_pids+=("$!")
  stop_marker "$REWIND_MARKER" &
  stop_pids+=("$!")
  stop_marker "$OPENCHAMBER_MARKER" &
  stop_pids+=("$!")
  stop_marker "$LEGACY_BOT_OCSINGLE_MARKER" &
  stop_pids+=("$!")
  stop_marker "$BOT_MARKER" &
  stop_pids+=("$!")
  stop_marker "$SERVER_MARKER" &
  stop_pids+=("$!")
  for id in "${GENERIC_PROC_IDS[@]}"; do
    stop_marker "$(generic_marker "$id")" &
    stop_pids+=("$!")
  done

  for pid in "${stop_pids[@]}"; do
    wait "$pid" || true
  done

  if docker_container_exists "$CLI_PROXY_CONTAINER"; then
    docker stop "$CLI_PROXY_CONTAINER" >/dev/null 2>&1 || true
  fi
}

stop_all() {
  stop_child_services

  stop_marker "$SUPERVISOR_MARKER"
}

status_marker() {
  local title="$1" marker="$2"
  echo "$title:"
  pgrep_marker "$marker" || echo "  stopped"
}

pgrep_marker() {
  local marker="$1" pid
  pid="$(pid_marker "$marker")" || true
  if [[ -n "$pid" ]]; then
    ps -fp "$pid" || true
  else
    return 1
  fi
}

status_docker() {
  echo "cli-proxy-api:"
  if ! docker_container_exists "$CLI_PROXY_CONTAINER"; then
    echo "  stopped"
    return 0
  fi

  local state health
  state="$(docker inspect -f '{{.State.Status}}' "$CLI_PROXY_CONTAINER" 2>/dev/null || echo unknown)"
  health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}}' "$CLI_PROXY_CONTAINER" 2>/dev/null || echo unknown)"
  echo "  container: $state"
  echo "  health: $health"

  if docker_container_running "$CLI_PROXY_CONTAINER"; then
    echo "  healthz: $(http_ok "$CLI_PROXY_HEALTH_URL" && echo ok || echo fail)"
  fi
}

status_all() {
  status_marker "supervisor" "$SUPERVISOR_MARKER"
  [[ "$CLI_PROXY_ENABLED" != "1" ]] || status_docker
  [[ "$OPENCODE_ENABLED" != "1" ]] || status_marker "opencode server" "$SERVER_MARKER"
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || status_marker "openchamber" "$OPENCHAMBER_MARKER"
  if [[ "$AGENTMEMORY_ENABLED" == "1" ]]; then
    echo "agentmemory:"
    echo "  $(systemd_service_active "$AGENTMEMORY_SYSTEMD_SERVICE" && echo running || echo stopped)"
  fi
  [[ "$REWIND_ENABLED" != "1" ]] || status_marker "opencode-rewind" "$REWIND_MARKER"
  [[ "$TELEGRAM_BOT_ENABLED" != "1" ]] || status_marker "telegram bot (group-topics)" "$BOT_MARKER"
  if [[ "$CLI_TG_ENABLED" == "1" ]]; then
    status_marker "telegram bot (cli-tg-bot)" "$CLI_TG_MARKER"
  else
    echo "telegram bot (cli-tg-bot):"
    echo "  disabled in stack (external supervisor owns it)"
  fi
  status_generic
}

json_escape() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//$'\n'/\\n}"
  value="${value//$'\r'/\\r}"
  value="${value//$'\t'/\\t}"
  # Any remaining control character would make the JSON invalid.
  value="$(printf '%s' "$value" | LC_ALL=C tr -d '\000-\037\177')"
  printf '%s' "$value"
}

status_shell_service_json() {
  local id="$1" name="$2" enabled="$3" marker="$4" health_url="${5:-}" disabled_reason="${6:-}" health_auth="${7:-false}"
  local pid running="false" healthy="null"

  if [[ "$enabled" != "true" ]]; then
    printf '{"id":"%s","name":"%s","enabled":false,"running":false,"healthy":null,"disabledReason":"%s","version":null}' \
      "$(json_escape "$id")" "$(json_escape "$name")" "$(json_escape "$disabled_reason")"
    return 0
  fi

  pid="$(pid_marker "$marker" 2>/dev/null || true)"
  if [[ -n "$pid" ]]; then
    running="true"
  fi

  if [[ -n "$health_url" && "$running" == "true" ]]; then
    if [[ "$health_auth" == "true" ]] && http_ok_auth "$health_url"; then
      healthy="true"
    elif [[ "$health_auth" != "true" ]] && http_ok "$health_url"; then
      healthy="true"
    else
      healthy="false"
    fi
  fi

  printf '{"id":"%s","name":"%s","enabled":true,"running":%s,"healthy":%s,"pid":%s,"version":%s}' \
    "$(json_escape "$id")" "$(json_escape "$name")" "$running" "$healthy" "${pid:-null}" \
    "$(service_version_json "$id")"
}

status_docker_json() {
  local running="false" healthy="null"
  if docker_container_running "$CLI_PROXY_CONTAINER"; then
    running="true"
    if http_ok "$CLI_PROXY_HEALTH_URL"; then
      healthy="true"
    else
      healthy="false"
    fi
  fi

  printf '{"id":"cli-proxy-api","name":"cli-proxy-api","enabled":true,"running":%s,"healthy":%s,"version":%s}' \
    "$running" "$healthy" "$(service_version_json "cli-proxy-api")"
}

status_systemd_json() {
  local running="false"
  systemd_service_active "$AGENTMEMORY_SYSTEMD_SERVICE" && running="true"
  printf '{"id":"agentmemory","name":"agentmemory","enabled":true,"running":%s,"healthy":null,"version":%s}' \
    "$running" "$(service_version_json "agentmemory")"
}

status_all_json() {
  VERSION_PROBE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/opencode-stack-version.XXXXXX")"
  trap 'rm -rf "$VERSION_PROBE_DIR"' EXIT
  version_probes_start_all
  wait || true

  printf '{"appName":"%s","stateDir":"%s","services":[' \
    "$(json_escape "$APP_NAME")" "$(json_escape "$STATE_DIR")"
  status_shell_service_json "supervisor" "supervisor" true "$SUPERVISOR_MARKER"
  [[ "$CLI_PROXY_ENABLED" != "1" ]] || { printf ','; status_docker_json; }
  [[ "$OPENCODE_ENABLED" != "1" ]] || { printf ','; status_shell_service_json "opencode-server" "opencode-server" true "$SERVER_MARKER" "http://127.0.0.1:4416/healthz" "" true; }
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || { printf ','; status_shell_service_json "openchamber" "openchamber" true "$OPENCHAMBER_MARKER" "http://127.0.0.1:${OPENCHAMBER_PORT}/health" "" false; }
  [[ "$AGENTMEMORY_ENABLED" != "1" ]] || { printf ','; status_systemd_json; }
  [[ "$REWIND_ENABLED" != "1" ]] || { printf ','; status_shell_service_json "opencode-rewind" "opencode-rewind" true "$REWIND_MARKER"; }
  [[ "$TELEGRAM_BOT_ENABLED" != "1" ]] || { printf ','; status_shell_service_json "telegram-bot" "telegram-bot" true "$BOT_MARKER"; }
  if [[ "$CLI_TG_ENABLED" == "1" ]]; then
    printf ','
    status_shell_service_json "cli-tg-bot" "cli-tg-bot" true "$CLI_TG_MARKER"
  fi
  local id
  for id in "${GENERIC_IDS[@]}"; do
    ! generic_enabled "$id" || { printf ','; status_generic_json "$id"; }
  done
  printf ']}'
  printf '\n'
}

start_detached() {
  require_password
  ensure_dirs

  if is_running "$SUPERVISOR_MARKER"; then
    log INFO "supervisor already running"
    return 0
  fi

  log INFO "starting supervisor detached"

  nohup env \
    OPENCODE_SERVER_PASSWORD="$OPENCODE_SERVER_PASSWORD" \
    OPENCHAMBER_UI_PASSWORD="$OPENCHAMBER_UI_PASSWORD" \
    OPENCODE_CMD="$OPENCODE_CMD" \
    OPENCHAMBER_CMD="$OPENCHAMBER_CMD" \
    BOT_CMD="$BOT_CMD" \
    CLI_PROXY_CONTAINER="$CLI_PROXY_CONTAINER" \
    CLI_PROXY_COMPOSE_FILE="$CLI_PROXY_COMPOSE_FILE" \
    CLI_PROXY_HEALTH_URL="$CLI_PROXY_HEALTH_URL" \
    CLI_TG_CMD="$CLI_TG_CMD" \
    CLI_TG_ENABLED="$CLI_TG_ENABLED" \
    OPENCODE_STACK_SERVICES_CONFIG="$OPENCODE_STACK_SERVICES_CONFIG" \
    OPENCODE_STACK_MARKER="$SUPERVISOR_MARKER" \
    "$SCRIPT_PATH" supervisor \
    >>"$LOG_DIR/supervisor.log" 2>&1 < /dev/null &

  printf '%s\n' "$!" >"$(pid_file "$SUPERVISOR_MARKER")"
  log INFO "started"
}

wait_for_stack_ready_after_restart() {
  require_cmd curl
  require_cmd ss

  wait_for_marker "$SUPERVISOR_MARKER" "supervisor" 20 1 || return 1
  [[ "$OPENCODE_ENABLED" != "1" ]] || wait_for_port 4416 "opencode server" 180 1 "$LOG_DIR/opencode-server.log" || return 1
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || wait_for_port "$OPENCHAMBER_PORT" "openchamber" 120 1 "$LOG_DIR/openchamber.log" || return 1
  [[ "$OPENCHAMBER_ENABLED" != "1" ]] || wait_for_http "http://127.0.0.1:${OPENCHAMBER_PORT}/health" "openchamber" 120 1 "$LOG_DIR/openchamber.log" || return 1
  [[ "$REWIND_ENABLED" != "1" ]] || wait_for_port "$REWIND_PORT" "opencode-rewind" 120 1 "$LOG_DIR/opencode-rewind.log" || return 1
  [[ "$CLI_PROXY_ENABLED" != "1" ]] || wait_for_http "$CLI_PROXY_HEALTH_URL" "cli-proxy-api" 60 1 "$LOG_DIR/cli-proxy-api.log" || return 1
  [[ "$TELEGRAM_BOT_ENABLED" != "1" ]] || wait_for_marker "$BOT_MARKER" "telegram bot (group-topics)" 60 1 || return 1
}

restart_worker() {
  require_password
  ensure_dirs

  log INFO "restart worker started"
  sleep 2
  if stop_all && resume_enabled_services && start_detached && wait_for_stack_ready_after_restart; then
    log INFO "restart worker finished"
    telegram_api_edit_message "${TELEGRAM_NOTIFY_SUCCESS_TEXT:-OpenCode stack restart completed. The bot is back online.}"
    return 0
  fi

  log ERROR "restart worker failed"
  telegram_api_edit_message "${TELEGRAM_NOTIFY_FAILURE_TEXT:-OpenCode stack restart failed. Check logs: /var/log/opencode-stack/restart.log}"
  return 1
}

restart_detached() {
  require_password
  ensure_dirs

  log INFO "scheduling detached restart"

  nohup env \
    OPENCODE_SERVER_PASSWORD="$OPENCODE_SERVER_PASSWORD" \
    OPENCHAMBER_UI_PASSWORD="$OPENCHAMBER_UI_PASSWORD" \
    OPENCODE_CMD="$OPENCODE_CMD" \
    OPENCHAMBER_CMD="$OPENCHAMBER_CMD" \
    BOT_CMD="$BOT_CMD" \
    CLI_PROXY_CONTAINER="$CLI_PROXY_CONTAINER" \
    CLI_PROXY_COMPOSE_FILE="$CLI_PROXY_COMPOSE_FILE" \
    CLI_PROXY_HEALTH_URL="$CLI_PROXY_HEALTH_URL" \
    CLI_TG_CMD="$CLI_TG_CMD" \
    CLI_TG_ENABLED="$CLI_TG_ENABLED" \
    OPENCODE_STACK_SERVICES_CONFIG="$OPENCODE_STACK_SERVICES_CONFIG" \
    TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}" \
    TELEGRAM_NOTIFY_CHAT_ID="${TELEGRAM_NOTIFY_CHAT_ID:-}" \
    TELEGRAM_NOTIFY_MESSAGE_ID="${TELEGRAM_NOTIFY_MESSAGE_ID:-}" \
    TELEGRAM_NOTIFY_THREAD_ID="${TELEGRAM_NOTIFY_THREAD_ID:-}" \
    TELEGRAM_NOTIFY_SUCCESS_TEXT="${TELEGRAM_NOTIFY_SUCCESS_TEXT:-}" \
    TELEGRAM_NOTIFY_FAILURE_TEXT="${TELEGRAM_NOTIFY_FAILURE_TEXT:-}" \
    "$SCRIPT_PATH" restart-worker \
    >>"$LOG_DIR/restart.log" 2>&1 < /dev/null &

  log INFO "restart scheduled"
}

supervisor() {
  require_password
  ensure_dirs

  if [[ -z "${OPENCODE_STACK_MARKER:-}" ]]; then
    export OPENCODE_STACK_MARKER="$SUPERVISOR_MARKER"
  fi
  printf '%s\n' "$$" >"$(pid_file "$SUPERVISOR_MARKER")"

  local server_restarts=()
  local openchamber_restarts=()
  local bot_restarts=()
  local cli_tg_restarts=()
  local proxy_restarts=()
  local generic_id generic_restarts_var
  for generic_id in "${GENERIC_PROC_IDS[@]}"; do
    declare -a "generic_restarts_${generic_id//-/_}=()"
  done

  trap 'log INFO "received stop signal"; trap - INT TERM; stop_child_services; exit 0' INT TERM

  log INFO "supervisor started"

  while true; do
    if [[ "$CLI_PROXY_ENABLED" == "1" ]] && ! service_paused "cli-proxy-api" && { ! docker_container_running "$CLI_PROXY_CONTAINER" || ! http_ok "$CLI_PROXY_HEALTH_URL"; }; then
      if can_restart proxy_restarts; then
        ensure_cli_proxy_api || log ERROR "cli-proxy-api restart failed"
      else
        log ERROR "cli-proxy-api restart limit reached"
      fi
    fi

    if [[ "$OPENCODE_ENABLED" == "1" ]] && ! service_paused "opencode-server" && { ! is_running "$SERVER_MARKER" || ! port_listening 4416; }; then
      if can_restart server_restarts; then
        ensure_opencode_server || log ERROR "opencode server restart failed"
      else
        log ERROR "opencode server restart limit reached"
      fi
    fi

    if [[ "$OPENCHAMBER_ENABLED" == "1" ]] && ! service_paused "openchamber" && { ! is_running "$OPENCHAMBER_MARKER" || ! port_listening "$OPENCHAMBER_PORT"; }; then
      if can_restart openchamber_restarts; then
        ensure_openchamber || log ERROR "openchamber restart failed"
      else
        log ERROR "openchamber restart limit reached"
      fi
    fi

    if [[ "$AGENTMEMORY_ENABLED" == "1" ]] && ! service_paused "agentmemory" && ! systemd_service_active "$AGENTMEMORY_SYSTEMD_SERVICE"; then
      ensure_agentmemory || log ERROR "agentmemory restart failed"
    fi

    if [[ "$REWIND_ENABLED" == "1" ]] && ! service_paused "opencode-rewind" && { ! is_running "$REWIND_MARKER" || ! port_listening "$REWIND_PORT"; }; then
      ensure_rewind || log ERROR "opencode-rewind restart failed"
    fi

    if [[ "$TELEGRAM_BOT_ENABLED" == "1" ]] && ! service_paused "telegram-bot" && ! is_running "$BOT_MARKER"; then
      if can_restart bot_restarts; then
        ensure_group_topics_bot || log ERROR "telegram bot restart failed"
      else
        log ERROR "telegram bot restart limit reached"
      fi
    fi

    if [[ "$CLI_TG_ENABLED" == "1" ]] && ! service_paused "cli-tg-bot" && ! is_running "$CLI_TG_MARKER"; then
      if can_restart cli_tg_restarts; then
        ensure_cli_tg_bot || log ERROR "telegram bot (cli-tg-bot) restart failed"
      else
        log ERROR "telegram bot (cli-tg-bot) restart limit reached"
      fi
    fi

    for generic_id in "${GENERIC_PROC_IDS[@]}"; do
      generic_enabled "$generic_id" && ! service_paused "$generic_id" && ! is_running "$(generic_marker "$generic_id")" || continue
      generic_restarts_var="generic_restarts_${generic_id//-/_}"
      if can_restart "$generic_restarts_var"; then
        ensure_generic_process "$generic_id" || log ERROR "$generic_id restart failed"
      else
        log ERROR "$generic_id restart limit reached"
      fi
    done

    sleep 5 &
    wait $! || true
  done
}

install_systemd() {
  [[ "$(id -u)" -eq 0 ]] || {
    log ERROR "install-systemd must be run as root"
    exit 1
  }

  cat >/etc/systemd/system/${APP_NAME}.service <<EOF
[Unit]
Description=OpenCode server, OpenChamber, CLIProxyAPI, and Telegram bot supervisor
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
Type=simple
Environment=OPENCODE_STACK_MARKER=${SUPERVISOR_MARKER}
EnvironmentFile=-/etc/default/${APP_NAME}
ExecStart=${SCRIPT_PATH} supervisor
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30
WorkingDirectory=/
StandardOutput=append:${LOG_DIR}/supervisor.log
StandardError=append:${LOG_DIR}/supervisor.log

[Install]
WantedBy=multi-user.target
EOF

  mkdir -p /etc/default
  touch /etc/default/${APP_NAME}
  chmod 600 /etc/default/${APP_NAME}

  systemctl daemon-reload
  systemctl enable ${APP_NAME}.service

  log INFO "systemd unit installed: ${APP_NAME}.service"
  log INFO "put OPENCODE_SERVER_PASSWORD into /etc/default/${APP_NAME}"
}

cmd="${1:-start}"

register_generic_services

case "$cmd" in
  start) start_detached ;;
  stop) stop_all ;;
  restart) restart_detached ;;
  start-service|start-svc) ensure_dirs; start_named_service "${2:-}" ;;
  stop-service|stop-svc) ensure_dirs; stop_named_service "${2:-}" ;;
  restart-service|restart-svc) ensure_dirs; restart_named_service "${2:-}" ;;
  restart-worker) restart_worker ;;
  restart-service-worker)
    ensure_dirs
    sleep 2
    stop_named_service "${2:-}"
    start_named_service "${2:-}"
    ;;
  status)
    if [[ "${2:-}" == "--json" ]]; then
      status_all_json
    else
      status_all
    fi
    ;;
  supervisor) supervisor ;;
  install-systemd) install_systemd ;;
  -h|--help|help) usage ;;
  *) usage; exit 2 ;;
esac
