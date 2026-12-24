#!/usr/bin/env bash
# Runs the Vitest suite in sequential batches of explicit test files.
# Batch size: TEST_BATCH_SIZE, default 20 = L-86 (measured 2026-12-24, see wiki/safety-limits.md).
# Usage: scripts/test-batches.sh [--dry-run] [path-prefix]
set -euo pipefail

size="${TEST_BATCH_SIZE:-20}"
[[ "$size" =~ ^[1-9][0-9]*$ ]] || { echo "test-batches: TEST_BATCH_SIZE must be a positive integer" >&2; exit 2; }

dry_run=0
if [[ "${1:-}" == "--dry-run" ]]; then
  dry_run=1
  shift
fi
prefix="${1:-tests}"

mapfile -t files < <(find "$prefix" -type f -name '*.test.ts' | LC_ALL=C sort)
total=${#files[@]}
[[ "$total" -gt 0 ]] || { echo "test-batches: no *.test.ts files under '$prefix'" >&2; exit 2; }

batches=$(( (total + size - 1) / size ))

if [[ "$dry_run" -eq 1 ]]; then
  for ((b = 0; b < batches; b++)); do
    printf 'batch %d/%d:' "$((b + 1))" "$batches"
    printf ' %s' "${files[@]:b * size:size}"
    printf '\n'
  done
  exit 0
fi

start=$SECONDS
for ((b = 0; b < batches; b++)); do
  batch=("${files[@]:b * size:size}")
  echo "[test-batches] batch $((b + 1))/$batches: ${#batch[@]} files"
  if ! ./node_modules/.bin/vitest run "${batch[@]}"; then
    echo "[test-batches] FAILED in batch $((b + 1))/$batches (files: ${batch[*]})" >&2
    exit 1
  fi
done

echo "[test-batches] PASSED: $batches batches, $total files, batch size $size, $((SECONDS - start)) s"
