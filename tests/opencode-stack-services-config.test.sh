#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
STACK_SCRIPT="$ROOT_DIR/opencode-stack.sh"
SERVICES_CONFIG="$ROOT_DIR/opencode-stack.services.conf"

fail() {
  printf 'not ok - %s\n' "$1" >&2
  exit 1
}

[[ -f "$SERVICES_CONFIG" ]] || fail "missing stack services config next to opencode-stack.sh"
grep -q '^REWIND_ENABLED="1"$' "$SERVICES_CONFIG" || fail "rewind is not enabled"
grep -q '^AGENTMEMORY_ENABLED="1"$' "$SERVICES_CONFIG" || fail "agentmemory is not enabled"
grep -q '^OPENCHAMBER_ENABLED="1"$' "$SERVICES_CONFIG" || fail "openchamber is not enabled"
grep -q 'OPENCODE_STACK_SERVICES_CONFIG' "$STACK_SCRIPT" || fail "stack script does not load services config"
grep -q 'ensure_rewind' "$STACK_SCRIPT" || fail "stack script does not manage rewind"
grep -q 'ensure_agentmemory' "$STACK_SCRIPT" || fail "stack script does not manage agentmemory"

printf 'ok - stack services config owns local service composition\n'
