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
grep -q '^OPENCODE_DIR="/"$' "$SERVICES_CONFIG" || fail "opencode does not start from the root workspace"
grep -q '^BOT_DIR="/var/opt/opencode-telegram-group-topics-bot"$' "$SERVICES_CONFIG" || fail "group-topics bot does not use its canonical repository"
grep -q '^TELEGRAM_BOT_VERSION_CMD="node -p \\"require('\''/var/opt/opencode-telegram-group-topics-bot/package.json'\'').version\\""$' "$SERVICES_CONFIG" || fail "group-topics bot version command is not canonical"
if grep -q '/tmp/opencode/' "$SERVICES_CONFIG"; then
  fail "stack services config retains a stale temporary checkout"
fi
grep -q 'OPENCODE_STACK_SERVICES_CONFIG' "$STACK_SCRIPT" || fail "stack script does not load services config"
grep -q 'ensure_rewind' "$STACK_SCRIPT" || fail "stack script does not manage rewind"
grep -q 'ensure_agentmemory' "$STACK_SCRIPT" || fail "stack script does not manage agentmemory"

printf 'ok - stack services config owns local service composition\n'
grep -q '^resume_enabled_services() {' opencode-stack.sh || fail 'restart worker has no enabled-service resume helper'
sed -n '/restart_worker()/,/^}/p' opencode-stack.sh | grep -q 'resume_enabled_services' || fail 'restart worker preserves pause markers'
