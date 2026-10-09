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
- [x] Task 9 review: APPROVE WITH NITS (oracle); nit test added (permission.reply rejects during auto-reject)
- [x] Task 10: models/providers/agents/variants (src/opencode/models.ts, session/selection.ts; model.list/agent.list; switchAgent/switchModel before prompt)
- [x] Task 11: commands/skills/MCP (command.list, skill.list, mcp.list/connect/disconnect, needs_auth/pending statuses)
- [x] Task 12: compact/rename/end/diff + remote_se_session (session.compact/update/diff/get; /end archives via metadata)
- [x] Task 13: scheduled-task executor (create/prompt/message.list/active/interrupt/remove) + schedule-parser (generate.text)
- [~] Task 14: build/lint/tests green (122 files / 780 tests), AGENTS.md V2 reference, graceful SIGTERM exit fix; final review pending
- [x] Old repo: move notice on feat/opencode-v2-migration (e07df43)

## 2026-10-08 — live E2E against V2 server :4097 (bot @opekbot, home /root/.config/multitreadsbot-ocv2)
Verified: /help /status /projects /sessions /new /end /abort /last /last_u /rename /commands /skills /mcps /ls
/worktree /task (+ scheduled run delivered) /tasklist /servers /server /service /start, prompt->reply via SSE,
topic auto-rename, agent/model/variant/context keyboard. Not verified live: photo/document/voice, permission/question
forms, lifecycle commands (start_oc/stop_oc/restart_oc — intentionally not run).

## Next: port missing functionality (after V2 migration)
- runRestore/alias onboarding (archive/old-github-main), devops topic (archive/test/feat/devops),
  TTS improvements (archive/test/feature/tts-multi-provider), server-monitor/failover (archive/bundles),
  fallbackUrl (archive/test-wip-prod-worktree), versions in status.

## 2026-10-09 — porting missing functionality (branch port/missing-features)
- [x] runRestore / alias onboarding (5 commits from archive/old-github-main)
- [x] fallbackUrl tunnel-first API (a15ef52, from archive/test-wip-prod-worktree; tlsCaFile not enforced)
- [x] TTS: SessionRoute to consumer, Gemini read prefix; branch-aware bot version in /status
- [x] DevOps topic (9 commits from archive/test/feat/devops) + fa5efcd realigned to real opencode-devops CLI
      (watchdog-check --dry-run, sync-github --dry-run only), b3a6d21 topic creation race, 2196d58 settings persistence
- [x] server-monitor/failover (ecf6e2c; opt-in SERVER_MONITOR_ENABLED, health via server.info())
- Live smoke (harness): /status, /devops, /devops_check, /devops_report, /servers, /new->prompt->/end OK.
- Backlog: devops texts not i18n; failover script only exists on host `test`;
  configure-remote-opencode-access.sh absent from local restore kit; review minors from Task 14.
