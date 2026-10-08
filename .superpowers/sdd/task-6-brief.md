## Task 6: Summary aggregator — V2 event types

**Files:**
- Modify: `src/summary/aggregator.ts`
- Modify: `tests/summary/aggregator.test.ts`

**V1 → V2 event mapping:**
- `message.updated` → `session.text.ended`, `session.step.ended`
- `message.part.updated` → `session.text.delta`, `session.reasoning.delta`, `session.tool.*`
- `session.error` → `session.execution.failed`, `session.step.failed`
- `session.status` (retry) → `session.retry.scheduled`
- `session.idle` → `session.idle` (preserved)
- `session.compacted` → `session.compaction.ended`
- `question.asked` → `form.created`
- `permission.asked` → `permission.asked` (new payload shape)

- [ ] **Step 1: Read current aggregator to understand all handled event types**

```bash
grep -n "case\|event.type\|EventType" src/summary/aggregator.ts | head -40
```

- [ ] **Step 2: Write failing tests for V2 event types**

In `tests/summary/aggregator.test.ts`, replace all V1 event fixtures:
```typescript
// V2 session.text.delta event
const textDeltaEvent = {
  type: "session.text.delta",
  sessionID: "ses-123",
  delta: "Hello world",
  durable: { aggregateID: "agg-1", seq: 1, version: 1 },
};
```

- [ ] **Step 3: Update aggregator to handle V2 event types**

Replace all V1 event type strings with V2 equivalents. Example:
```typescript
// Before:
case "message.part.updated": ...
case "session.idle": ...
// After:
case "session.text.delta": ...
case "session.idle": ... // preserved
```

- [ ] **Step 4: Run tests**

```bash
npm test -- tests/summary/aggregator.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/summary/aggregator.ts tests/summary/aggregator.test.ts
git commit -m "feat(aggregator): V2 SSE event types"
```

---

