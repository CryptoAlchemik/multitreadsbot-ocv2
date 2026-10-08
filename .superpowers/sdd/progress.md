# OpenCode V2 Migration — Progress Ledger

## Branch
feat/opencode-v2-migration (created from feat/remote-server-availability)

## Tasks

- [ ] Phase 0: npm ci + baseline build/test output
- [ ] Phase 1: Replace SDK, client factory, singleton providers, error boundary
- [ ] Phase 2: V2 location model, internal types, location-aware scope
- [ ] Phase 3: health/projects/sessions API
- [ ] Phase 4: prompt/attachments/interrupt
- [ ] Phase 5: SSE pipeline (event adapter, per-server subscriber, internal events)
- [ ] Phase 6: Message history + final delivery
- [ ] Phase 7: V2 forms (full field types)
- [ ] Phase 8: Permissions
- [ ] Phase 9: Models/providers/agents/variants
- [ ] Phase 10: Commands/skills/MCP
- [ ] Phase 11: Compaction/context/costs/diffs
- [ ] Phase 12: Scheduled tasks
- [ ] Phase 14: Test strategy update
Task 0: dependency swap complete (commits ae18355..76c3401; review finding intentionally resolved by Task 1)
Task 1: complete (commits 76c3401..c0a144c; review clean)
Task 2: complete (commits c0a144c..02ae971; review clean)
Task 3: API migration implemented (commits 02ae971..1fca514 plus 90c066d cursor review fix; remaining history-related test mocks deferred to Task 7)
Task 4: complete (commits 90c066d..05e08e8; review clean)
Task 5: complete (commit dervied from 05e08e8; direct implementation after Terra subagent limit; V2 global stream tests/lint pass)

Task 6: complete (commits 4de987f..4e3a300; review clean)
Task 7: complete (commits 4e3a300..3490049; review clean)
Task 8: complete (commits 3490049..48f06d5; review clean)

Task 9: implemented (commit 48f06d5..d6139cd; focused tests 51/51 pass; independent review PENDING)

## 2026-10-08 — moved to repo CryptoAlchemik/multitreadsbot-ocv2 (/var/opt/multitreadsbot-ocv2)
- Artifacts recovered from host `test` (old lively-otter worktree, HEAD d6139cd).
- Baseline after npm ci: tsc 66 errors in 18 files (/tmp/opencode/v2-baseline.txt);
  vitest 4 files / 15 tests failing (end, sessions, status, context) + 1 unhandled error.
- NOTE: plan file paths for Tasks 10-13 are stale (real paths: src/model, src/variant, src/agent,
  src/bot/commands/*, src/pinned, src/scheduled-task). API shapes in plan must be verified
  against @opencode/client types (Task 9 showed flat params, not path/body).

## Remaining
- [ ] Task 9 review
- [ ] Task 10: models/providers/agents/variants
- [ ] Task 11: commands/skills/MCP
- [ ] Task 12: compact/rename/end/diff (+ remote_se_session)
- [ ] Task 13: scheduled-task executor + schedule-parser
- [ ] Task 14: full build/lint/test, AGENTS.md V2 reference, final review
- [ ] Old repo: move notice on feat/opencode-v2-migration
