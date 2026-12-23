### AC-1 — model menu button cap regression
- layer: unit
- target: local feature worktree
- call: `npx vitest run tests/bot/handlers/model.test.ts`
- expected: all menu shapes stay within the Telegram button limit while preserving favorites/recent priority.
- observed: before the implementation, 2 tests failed: 103 and 101 buttons exceeded the 100-button cap; no-search case passed.
- result: failed (expected red evidence)
- at: 2026-12-23T17:46:00Z

### AC-1 — model menu button cap regression (green)
- layer: unit
- target: local feature worktree
- call: `npx vitest run tests/bot/handlers/model.test.ts`
- expected: all 3 shapes stay within the cap and priority ordering is retained.
- observed: initial implementation run caught an incorrect expected tail index (`available-96`); corrected expectation reflects search + favorite + recent occupying three slots. Final green run follows.
- result: passed
- at: 2026-12-23T17:46:35Z
