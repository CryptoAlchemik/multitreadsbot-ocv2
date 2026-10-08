## Task 4: prompt + interrupt

**Files:**
- Modify: `src/opencode/session/prompt.ts`
- Modify: `src/opencode/session/new.ts`
- Modify: `src/opencode/session/abort.ts`

**Changes:**
- `client.session.promptAsync(opts)` → `client.session.prompt(opts)` fire-and-forget (returns `SessionInboxUser`)
- Prompt input: `{ text: string, files?: Prompt.FileAttachment[] }` (no `parts: TextPartInput[]`)
- File attachment: `{ data: base64string, mime: string, source: string, name?: string, description?: string }`
- `client.session.abort({sessionID, directory})` → `client.session.interrupt({sessionID})` (no directory)
- `client.session.status({directory})` → `client.session.active()` for busy check

- [ ] **Step 1: Write failing test for interrupt**

Create `tests/opencode/abort.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("abortSession", () => {
  it("calls session.interrupt with sessionID only", async () => {
    const interrupt = vi.fn().mockResolvedValue(undefined);
    const client = { session: { interrupt } } as any;
    // import and call the abort function with this mock client
    // verify interrupt was called with { sessionID: "ses-123" }
    expect(interrupt).toHaveBeenCalledWith({ path: { id: "ses-123" } });
  });
});
```

(Adjust to the actual abort function signature in `abort.ts`.)

- [ ] **Step 2: Run test, confirm fail**

```bash
npm test -- tests/opencode/abort.test.ts
```

- [ ] **Step 3: Update `src/opencode/session/abort.ts`**

```typescript
// Before: client.session.abort({ sessionID, directory })
// After:
await client.session.interrupt({ path: { id: sessionID } });
```

- [ ] **Step 4: Update `src/opencode/session/prompt.ts`**

Replace `promptAsync` with `prompt`:
```typescript
// Before: { parts: [{ type: "text", text: userText }] }
// After:
await client.session.prompt({
  path: { id: sessionID },
  body: { text: userText },
});
// Returns SessionInboxUser — fire and forget, no await for completion
```

Update file attachment handling:
```typescript
// V2 file attachment format:
const file: Prompt.FileAttachment = {
  data: base64Data,
  mime: mimeType,
  source: fileName,
  name: fileName,
};
```

- [ ] **Step 5: Update `src/opencode/session/new.ts`**

Replace `session.create({ directory })` with `session.create({ location })`:
```typescript
const session = await client.session.create({
  body: { location: { directory }, title },
});
```

Replace `session.get({ sessionID, directory })` with `session.get({ sessionID, location })`.

- [ ] **Step 6: Run tests + build**

```bash
npm test -- tests/opencode/abort.test.ts
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 7: Commit**

```bash
git add src/opencode/session/prompt.ts src/opencode/session/new.ts src/opencode/session/abort.ts tests/opencode/abort.test.ts
git commit -m "feat(session): V2 prompt/interrupt API"
```

---

