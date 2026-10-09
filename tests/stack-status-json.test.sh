#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
STACK_SCRIPT="$ROOT_DIR/opencode-stack.sh"

fail() {
  printf 'not ok - %s\n' "$1" >&2
  exit 1
}

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/stack-status-json.XXXXXX")"
STATE_DIR="$WORK_DIR/state"
LOG_DIR="$WORK_DIR/log"
SCRIPT="$WORK_DIR/opencode-stack.sh"
mkdir -p "$STATE_DIR" "$LOG_DIR"
cp "$STACK_SCRIPT" "$SCRIPT"

cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

run_stack() {
  OPENCODE_STACK_ENV_FILE="$WORK_DIR/none.env" \
    OPENCODE_STACK_SERVICES_CONFIG="$WORK_DIR/services.conf" \
    STATE_DIR="$STATE_DIR" LOG_DIR="$LOG_DIR" \
    bash "$SCRIPT" "$@"
}

# Every built-in service is disabled so only the generic probes are reported.
write_config() {
  cat >"$WORK_DIR/services.conf" <<EOF
OPENCODE_ENABLED="0"
OPENCHAMBER_ENABLED="0"
AGENTMEMORY_ENABLED="0"
REWIND_ENABLED="0"
TELEGRAM_BOT_ENABLED="0"
CLI_PROXY_ENABLED="0"
CLI_TG_ENABLED="0"
$1
EOF
}

# check_json <stdout-file> <python-expression-on-data-d>
check_json() {
  python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
ok = eval(sys.argv[2], {"d": d})
sys.exit(0 if ok else 1)
' "$1" "$2"
}

# Case 1: control characters in version output keep status --json valid.
write_config '
STACK_PROCESS_SERVICES="ctrl-svc"
CTRL_SVC_ENABLED="1"
CTRL_SVC_DIR="/"
CTRL_SVC_VERSION_CMD="printf '\''\033[31m1.2.3\033[0m\\n\001\177\n'\''"
'
run_stack status --json >"$WORK_DIR/ctrl.json" 2>"$WORK_DIR/ctrl.err" \
  || fail "status --json failed with control-char version output"
check_json "$WORK_DIR/ctrl.json" \
  'any(s["id"] == "ctrl-svc" and isinstance(s["version"], str) and "1.2.3" in s["version"] for s in d["services"])' \
  || fail "status --json is not valid JSON or lost the sanitized version for control-char output"
printf 'ok - control characters in version output keep status --json valid\n'

# Case 2: slow version commands run in parallel and finish inside the budget.
write_config '
STACK_PROCESS_SERVICES="slow-a slow-b slow-c"
SLOW_A_ENABLED="1"
SLOW_A_DIR="/"
SLOW_A_VERSION_CMD="sleep 30; echo 9.9.9"
SLOW_B_ENABLED="1"
SLOW_B_DIR="/"
SLOW_B_VERSION_CMD="sleep 30; echo 9.9.9"
SLOW_C_ENABLED="1"
SLOW_C_DIR="/"
SLOW_C_VERSION_CMD="sleep 30; echo 9.9.9"
'
start_ns="$(date +%s%N)"
run_stack status --json >"$WORK_DIR/slow.json" 2>/dev/null \
  || fail "status --json failed with slow version commands"
elapsed_ms="$(( ($(date +%s%N) - start_ns) / 1000000 ))"
[[ "$elapsed_ms" -lt 6000 ]] || fail "status --json took ${elapsed_ms}ms with three slow version commands (budget 6000ms)"
check_json "$WORK_DIR/slow.json" \
  'all(s["version"] is None for s in d["services"] if s["id"].startswith("slow-"))' \
  || fail "timed-out version commands should report null versions"
printf 'ok - slow version commands finish in %sms\n' "$elapsed_ms"

# Case 3: reserved and case-duplicate ids are rejected.
write_config '
STACK_PROCESS_SERVICES="SUPERVISOR Probe probe"
PROBE_ENABLED="1"
PROBE_DIR="/"
'
run_stack status --json >"$WORK_DIR/reserved.json" 2>/dev/null \
  || fail "status --json failed with reserved ids"
check_json "$WORK_DIR/reserved.json" \
  'sum(1 for s in d["services"] if s["id"].lower() == "supervisor") == 1 and sum(1 for s in d["services"] if s["id"].lower() == "probe") == 1 and any(s["id"] == "Probe" for s in d["services"])' \
  || fail "reserved or case-duplicate generic ids were not rejected"
printf 'ok - reserved and case-duplicate generic ids are rejected\n'
