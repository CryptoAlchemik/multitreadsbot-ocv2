#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
STACK_SCRIPT="$ROOT_DIR/opencode-stack.sh"

fail() {
  printf 'not ok - %s\n' "$1" >&2
  exit 1
}

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ocv2-password-env.XXXXXX")"
STATE_DIR="$WORK_DIR/state"
LOG_DIR="$WORK_DIR/log"
SCRIPT="$WORK_DIR/opencode-stack.sh"
mkdir -p "$STATE_DIR" "$LOG_DIR"
cp "$STACK_SCRIPT" "$SCRIPT"

cleanup() {
  local name
  for name in ocv2-bot probe-svc; do
    run_stack stop-service "$name" >/dev/null 2>&1 || true
  done
  rm -rf "$WORK_DIR"
}

run_stack() {
  OPENCODE_STACK_ENV_FILE="$WORK_DIR/none.env" \
    OPENCODE_STACK_SERVICES_CONFIG="$WORK_DIR/services.conf" \
    STATE_DIR="$STATE_DIR" LOG_DIR="$LOG_DIR" \
    bash "$SCRIPT" "$@"
}

# Sets OPENCODE_SERVER_PASSWORD in the caller's environment: "unset" removes it,
# anything else (including the empty string) exports it as-is.
set_password() {
  if [[ "$1" == unset ]]; then
    unset OPENCODE_SERVER_PASSWORD
  else
    export OPENCODE_SERVER_PASSWORD="$1"
  fi
}

make_probe() {
  local name="$1" out="$WORK_DIR/$1.out"
  cat >"$WORK_DIR/$name.sh" <<EOF
#!/usr/bin/env bash
if [[ ! -v OPENCODE_SERVER_PASSWORD ]]; then
  echo absent >"$out"
elif [[ -z "\$OPENCODE_SERVER_PASSWORD" ]]; then
  echo empty >"$out"
else
  echo "set:\${#OPENCODE_SERVER_PASSWORD}" >"$out"
fi
exec sleep 300
EOF
  chmod +x "$WORK_DIR/$name.sh"
}

trap cleanup EXIT

make_probe ocv2-probe
make_probe svc-probe

cat >"$WORK_DIR/services.conf" <<EOF
STACK_PROCESS_SERVICES="ocv2-bot probe-svc"
OCV2_BOT_ENABLED="1"
OCV2_BOT_DIR="$WORK_DIR"
OCV2_BOT_CMD="$WORK_DIR/ocv2-probe.sh"
OCV2_BOT_UNSET_ENV="OPENCODE_SERVER_PASSWORD"
PROBE_SVC_ENABLED="1"
PROBE_SVC_DIR="$WORK_DIR"
PROBE_SVC_CMD="$WORK_DIR/svc-probe.sh"
PROBE_SVC_UNSET_ENV=""
EOF

wait_for_probe() {
  local out="$1" count=0
  while [[ ! -s "$out" ]]; do
    ((++count)) || true
    [[ "$count" -lt 50 ]] || return 1
    sleep 0.2
  done
  cat "$out"
}

# check_service <service-id> <probe-out-name> <label> <password> <expected>
check_service() {
  local service="$1" probe="$2" label="$3" password="$4" expected="$5" result
  rm -f "$WORK_DIR/$probe.out"
  run_stack stop-service "$service" >/dev/null 2>&1 || true
  set_password "$password"
  run_stack start-service "$service" >/dev/null 2>&1 \
    || fail "$label: start-service $service failed"
  result="$(wait_for_probe "$WORK_DIR/$probe.out")" \
    || fail "$label: $service probe never reported"
  run_stack stop-service "$service" >/dev/null 2>&1 || true
  [[ "$result" == "$expected" ]] \
    || fail "$label: $service child saw OPENCODE_SERVER_PASSWORD as '$result', expected $expected"
  printf 'ok - %s: %s child reports %s\n' "$label" "$service" "$expected"
}

check_service ocv2-bot ocv2-probe "bot, password unset" unset absent
check_service ocv2-bot ocv2-probe "bot, password set" x absent
check_service ocv2-bot ocv2-probe "bot, password empty" "" absent
check_service probe-svc svc-probe "generic, password unset" unset absent
check_service probe-svc svc-probe "generic, password empty" "" absent
check_service probe-svc svc-probe "generic, password set" x set:1

# Without OCV2_BOT_UNSET_ENV in the services config, the script default must
# keep OPENCHAMBER_UI_PASSWORD (derived from OPENCODE_SERVER_PASSWORD) away from the bot.
cat >"$WORK_DIR/ui-probe.sh" <<EOF
#!/usr/bin/env bash
if [[ -v OPENCHAMBER_UI_PASSWORD ]]; then
  echo ui-set >"$WORK_DIR/ui-probe.out"
else
  echo ui-absent >"$WORK_DIR/ui-probe.out"
fi
exec sleep 300
EOF
chmod +x "$WORK_DIR/ui-probe.sh"

cat >"$WORK_DIR/services-default.conf" <<EOF
STACK_PROCESS_SERVICES="ocv2-bot"
OCV2_BOT_ENABLED="1"
OCV2_BOT_DIR="$WORK_DIR"
OCV2_BOT_CMD="$WORK_DIR/ui-probe.sh"
EOF

run_stack_default() {
  OPENCODE_STACK_ENV_FILE="$WORK_DIR/none.env" \
    OPENCODE_STACK_SERVICES_CONFIG="$WORK_DIR/services-default.conf" \
    STATE_DIR="$STATE_DIR" LOG_DIR="$LOG_DIR" \
    bash "$SCRIPT" "$@"
}

rm -f "$WORK_DIR/ui-probe.out"
run_stack_default stop-service ocv2-bot >/dev/null 2>&1 || true
unset OPENCHAMBER_UI_PASSWORD
export OPENCODE_SERVER_PASSWORD=x
run_stack_default start-service ocv2-bot >/dev/null 2>&1 \
  || fail "default unset: start-service ocv2-bot failed"
ui_result="$(wait_for_probe "$WORK_DIR/ui-probe.out")" \
  || fail "default unset: ocv2-bot probe never reported"
run_stack_default stop-service ocv2-bot >/dev/null 2>&1 || true
[[ "$ui_result" == "ui-absent" ]] \
  || fail "default unset: ocv2-bot child saw OPENCHAMBER_UI_PASSWORD ($ui_result)"
printf 'ok - default unset: ocv2-bot child does not get OPENCHAMBER_UI_PASSWORD\n'
