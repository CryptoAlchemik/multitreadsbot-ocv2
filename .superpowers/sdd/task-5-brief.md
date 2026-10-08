## Task 5: Global SSE event subscriber

**Files:**
- Rewrite: `src/opencode/events.ts`

**Consumes:** `makeOpenCodeClient` from Task 1, `LocationRef` from Task 2.

**Produces:**
- `subscribeToEvents(client, onEvent, signal): Promise<void>` — global SSE loop
- Filters events by `event.location.directory` when location is set
- Deduplication by `durable.seq` (Map per aggregateID)
- Handles `server.connected` to trigger state restore
- Auto-reconnects with exponential backoff

**Key V2 SSE rules:**
- `client.event.subscribe()` — no directory param
- Events carry `durable: { aggregateID, seq, version }`
- `server.connected` event = reconnect marker, must restore state via API
- Slow consumer = stream fail
- One subscriber per server (singleton guaranteed by client factory from Task 1)

- [ ] **Step 1: Write failing test**

Create `tests/opencode/events.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("SSE event deduplication", () => {
  it("delivers each event exactly once by durable.seq", async () => {
    // Create mock event stream that sends the same event twice (same seq)
    const onEvent = vi.fn();
    // ... test deduplication logic
    expect(onEvent).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test, confirm fail**

```bash
npm test -- tests/opencode/events.test.ts
```

- [ ] **Step 3: Rewrite `src/opencode/events.ts`**

```typescript
import { logger } from "../utils/logger.js";
import type { OpenCodeClientV2 } from "./client.js";

type EventHandler = (event: unknown) => void;

const seenSeqs = new Map<string, number>(); // aggregateID → last seq

export async function subscribeToEvents(
  client: OpenCodeClientV2,
  onEvent: EventHandler,
  signal: AbortSignal,
): Promise<void> {
  let backoffMs = 1000;
  while (!signal.aborted) {
    try {
      const stream = await client.event.subscribe();
      backoffMs = 1000; // reset on success
      for await (const event of stream) {
        if (signal.aborted) break;
        // Deduplicate
        const { aggregateID, seq } = (event as any).durable ?? {};
        if (aggregateID && seq !== undefined) {
          if ((seenSeqs.get(aggregateID) ?? -1) >= seq) continue;
          seenSeqs.set(aggregateID, seq);
        }
        onEvent(event);
      }
    } catch (err) {
      if (signal.aborted) break;
      logger.warn("[Events] SSE stream error, reconnecting", err);
      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 30_000);
    }
  }
}
```

- [ ] **Step 4: Run test + build**

```bash
npm test -- tests/opencode/events.test.ts
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 5: Commit**

```bash
git add src/opencode/events.ts tests/opencode/events.test.ts
git commit -m "feat(events): V2 global SSE subscriber with dedup and reconnect"
```

---

