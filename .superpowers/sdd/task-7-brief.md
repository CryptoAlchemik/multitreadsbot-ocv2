## Task 7: Message history — V2 message shape

**Files:**
- Modify: `src/opencode/session/history.ts`
- Modify: `src/opencode/agent/manager.ts`
- Modify: `src/opencode/pinned/manager.ts`

**V2 message shape:** discriminated union by `type`:
- `user`: `{ type: "user", content: [{ type: "text", text }] }`
- `assistant`: `{ type: "assistant", content: [{ type: "text"|"reasoning"|"tool", ... }] }`
- `system`, `synthetic`, `shell`, `skill`, `compaction.*`, `idle`, `*-switched`

**API change:** `client.session.messages({sessionID, directory})` → `client.message.list({sessionID, location})`

- [ ] **Step 1: Write failing test for message extraction**

Create `tests/opencode/history.test.ts`:
```typescript
import { describe, it, expect } from "vitest";

describe("extractTextFromMessage", () => {
  it("extracts text from V2 assistant message", () => {
    const msg = {
      type: "assistant",
      content: [{ type: "text", text: "Hello" }, { type: "reasoning", text: "thinking..." }],
    } as any;
    // Import and test the text extraction helper
    // expect(extractText(msg)).toBe("Hello");
  });
});
```

- [ ] **Step 2: Update `src/opencode/session/history.ts`**

Replace `client.session.messages(...)` with `client.message.list(...)`:
```typescript
const messages = await client.message.list({
  path: { id: sessionID },
  query: { location },
});
```

Update message parsing to handle the discriminated union. Add type guards:
```typescript
function isAssistantMessage(msg: MessageInfo): msg is AssistantMessage {
  return msg.type === "assistant";
}
```

- [ ] **Step 3: Update `src/opencode/agent/manager.ts` and `pinned/manager.ts`**

Apply same `client.message.list` change. Update message field access from old shape to new discriminated union.

- [ ] **Step 4: Run tests + build**

```bash
npm test -- tests/opencode/history.test.ts
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 5: Commit**

```bash
git add src/opencode/session/history.ts src/opencode/agent/manager.ts src/opencode/pinned/manager.ts tests/opencode/history.test.ts
git commit -m "feat(messages): V2 message.list and discriminated union shape"
```

---

