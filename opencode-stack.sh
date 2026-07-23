#!/usr/bin/env bash
set -euo pipefail

APP_NAME="opencode-stack"

CONFIGURABLE_VARIABLES=(
  OPENCODE_STACK_ENV_FILE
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

export OPENCODE_SERVER_PASSWORD="${OPENCODE_SERVER_PASSWORD:-}"
export OPENCHAMBER_UI_PASSWORD="${OPENCHAMBER_UI_PASSWORD:-$OPENCODE_SERVER_PASSWORD}"

OPENCODE_DIR="${OPENCODE_DIR:-/var/opt/opencode}"
OPENCODE_BIN="${OPENCODE_BIN:-/root/.nvm/versions/node/v24.15.0/bin/opencode}"
DEFAULT_OPENCODE_CMD="$OPENCODE_BIN serve --pure --port 4416 --hostname 0.0.0.0"
LEGACY_DEFAULT_OPENCODE_CMD="$OPENCODE_BIN serve --port 4416 --hostname 0.0.0.0"
OPENCODE_CMD="${OPENCODE_CMD:-$DEFAULT_OPENCODE_CMD}"
if [[ "$OPENCODE_CMD" == "$LEGACY_DEFAULT_OPENCODE_CMD" ]]; then
  OPENCODE_CMD="$DEFAULT_OPENCODE_CMD"
fi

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
LEGACY_BOT_OCSINGLE_MARKER="${APP_NAME}.telegram-bot-ocsingle"

RESTART_LIMIT="${RESTART_LIMIT:-5}"
RESTART_WINDOW="${RESTART_WINDOW:-60}"

for variable_name in "${CONFIGURABLE_VARIABLES[@]}"; do
  if [[ -n "${CALLER_VARIABLE_SET[$variable_name]:-}" ]]; then
    printf -v "$variable_name" '%s' "${CALLER_VARIABLE_VALUE[$variable_name]}"
  fi
done
OPENCODE_STACK_ENV_FILE="$STACK_ENV_FILE"
unset CALLER_VARIABLE_SET CALLER_VARIABLE_VALUE CONFIGURABLE_VARIABLES STACK_ENV_FILE variable_name

SCRIPT_PATH="$(readlink -f "$0")"

usage() {
  cat <<EOF
Usage: $0 [start|stop|restart|status|supervisor|install-systemd]

Environment:
  OPENCODE_STACK_ENV_FILE    default: /etc/default/opencode-stack
  OPENCODE_SERVER_PASSWORD   required for start/supervisor
  OPENCODE_CMD               default: opencode serve --pure --port 4416 --hostname 0.0.0.0
  OPENCHAMBER_CMD            default: openchamber serve --foreground --host 0.0.0.0 --port 3010
  BOT_CMD                    default: env NODE_OPTIONS=--dns-result-order=ipv4first npm start
  CLI_TG_CMD                 default: python3 -u tg_bot.py
  CLI_TG_ENABLED             default: 0 (external supervisor owns cli-tg-bot)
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

start_shell_service() {
  local name="$1" marker="$2" dir="$3" cmd="$4" logfile="$5"

  if is_running "$marker"; then
    log INFO "$name already running"
    return 0
  fi

  log INFO "starting $name"

  (
    cd "$dir"
    exec env \
      OPENCODE_STACK_MARKER="$marker" \
      OPENCODE_SERVER_PASSWORD="${OPENCODE_SERVER_PASSWORD:-}" \
      OPENCHAMBER_UI_PASSWORD="${OPENCHAMBER_UI_PASSWORD:-}" \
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
  start_shell_service \
    "telegram bot (group-topics)" \
    "$BOT_MARKER" \
    "$BOT_DIR" \
    "$BOT_CMD" \
    "$LOG_DIR/telegram-bot.log"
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

stop_all() {
  log INFO "stopping services"

  local stop_pids=()

  stop_marker "$CLI_TG_MARKER" &
  stop_pids+=("$!")
  stop_marker "$OPENCHAMBER_MARKER" &
  stop_pids+=("$!")
  stop_marker "$LEGACY_BOT_OCSINGLE_MARKER" &
  stop_pids+=("$!")
  stop_marker "$BOT_MARKER" &
  stop_pids+=("$!")
  stop_marker "$SERVER_MARKER" &
  stop_pids+=("$!")

  for pid in "${stop_pids[@]}"; do
    wait "$pid" || true
  done

  if docker_container_exists "$CLI_PROXY_CONTAINER"; then
    docker stop "$CLI_PROXY_CONTAINER" >/dev/null 2>&1 || true
  fi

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
  status_docker
  status_marker "opencode server" "$SERVER_MARKER"
  status_marker "openchamber" "$OPENCHAMBER_MARKER"
  status_marker "telegram bot (group-topics)" "$BOT_MARKER"
  if [[ "$CLI_TG_ENABLED" == "1" ]]; then
    status_marker "telegram bot (cli-tg-bot)" "$CLI_TG_MARKER"
  else
    echo "telegram bot (cli-tg-bot):"
    echo "  disabled in stack (external supervisor owns it)"
  fi
}

json_escape() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//$'\n'/\\n}"
  value="${value//$'\r'/\\r}"
  value="${value//$'\t'/\\t}"
  printf '%s' "$value"
}

status_shell_service_json() {
  local id="$1" name="$2" enabled="$3" marker="$4" health_url="${5:-}" disabled_reason="${6:-}" health_auth="${7:-false}"
  local pid running="false" healthy="null"

  if [[ "$enabled" != "true" ]]; then
    printf '{"id":"%s","name":"%s","enabled":false,"running":false,"healthy":null,"disabledReason":"%s"}' \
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

  printf '{"id":"%s","name":"%s","enabled":true,"running":%s,"healthy":%s,"pid":%s}' \
    "$(json_escape "$id")" "$(json_escape "$name")" "$running" "$healthy" "${pid:-null}"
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

  printf '{"id":"cli-proxy-api","name":"cli-proxy-api","enabled":true,"running":%s,"healthy":%s}' \
    "$running" "$healthy"
}

status_all_json() {
  printf '{"appName":"%s","stateDir":"%s","services":[' \
    "$(json_escape "$APP_NAME")" "$(json_escape "$STATE_DIR")"
  status_shell_service_json "supervisor" "supervisor" true "$SUPERVISOR_MARKER"
  printf ','
  status_docker_json
  printf ','
  status_shell_service_json "opencode-server" "opencode-server" true "$SERVER_MARKER" "http://127.0.0.1:4416/healthz" "" true
  printf ','
  status_shell_service_json "openchamber" "openchamber" true "$OPENCHAMBER_MARKER" "http://127.0.0.1:${OPENCHAMBER_PORT}/health"
  printf ','
  status_shell_service_json "telegram-bot" "telegram-bot" true "$BOT_MARKER"
  printf ','
  if [[ "$CLI_TG_ENABLED" == "1" ]]; then
    status_shell_service_json "cli-tg-bot" "cli-tg-bot" true "$CLI_TG_MARKER"
  else
    status_shell_service_json "cli-tg-bot" "cli-tg-bot" false "$CLI_TG_MARKER" "" "external supervisor owns it"
  fi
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
    OPENCODE_STACK_MARKER="$SUPERVISOR_MARKER" \
    "$SCRIPT_PATH" supervisor \
    >>"$LOG_DIR/supervisor.log" 2>&1 < /dev/null &

  printf '%s\n' "$!" >"$(pid_file "$SUPERVISOR_MARKER")"
  log INFO "started"
}

restart_worker() {
  require_password
  ensure_dirs

  log INFO "restart worker started"
  sleep 2
  stop_all
  start_detached
  log INFO "restart worker finished"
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

  trap 'log INFO "received stop signal"; stop_all; exit 0' INT TERM

  log INFO "supervisor started"

  while true; do
    if ! docker_container_running "$CLI_PROXY_CONTAINER" || ! http_ok "$CLI_PROXY_HEALTH_URL"; then
      if can_restart proxy_restarts; then
        ensure_cli_proxy_api || log ERROR "cli-proxy-api restart failed"
      else
        log ERROR "cli-proxy-api restart limit reached"
      fi
    fi

    if ! is_running "$SERVER_MARKER" || ! port_listening 4416; then
      if can_restart server_restarts; then
        ensure_opencode_server || log ERROR "opencode server restart failed"
      else
        log ERROR "opencode server restart limit reached"
      fi
    fi

    if ! is_running "$OPENCHAMBER_MARKER" || ! port_listening "$OPENCHAMBER_PORT"; then
      if can_restart openchamber_restarts; then
        ensure_openchamber || log ERROR "openchamber restart failed"
      else
        log ERROR "openchamber restart limit reached"
      fi
    fi

    if ! is_running "$BOT_MARKER"; then
      if can_restart bot_restarts; then
        ensure_group_topics_bot || log ERROR "telegram bot restart failed"
      else
        log ERROR "telegram bot restart limit reached"
      fi
    fi

    if [[ "$CLI_TG_ENABLED" == "1" ]] && ! is_running "$CLI_TG_MARKER"; then
      if can_restart cli_tg_restarts; then
        ensure_cli_tg_bot || log ERROR "telegram bot (cli-tg-bot) restart failed"
      else
        log ERROR "telegram bot (cli-tg-bot) restart limit reached"
      fi
    fi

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

case "$cmd" in
  start) start_detached ;;
  stop) stop_all ;;
  restart) restart_detached ;;
  restart-worker) restart_worker ;;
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
