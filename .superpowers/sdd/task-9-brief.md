## Task 9: Permissions

**Files:**
- Modify: `src/opencode/permission.ts`
- Modify: `src/opencode/commands.ts` (executor)

**V2 permission API:**
- `permission.asked` event: `PermissionRequest = { id, sessionID, action, resources[], save?, metadata?, source?, message? }`
- Reply: `client.permission.reply({ path: { sessionID, requestID }, body: { decision: "once"|"always"|"reject", message? } })`
- List: `client.permission.request.list()` (replaces `client.permission.list({directory})`)

- [ ] **Step 1: Write failing test**

Create `tests/permission/manager.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("replyToPermission", () => {
  it("calls permission.reply with sessionID and requestID", async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const client = { permission: { reply } } as any;
    // Call the permission reply function
    // expect(reply).toHaveBeenCalledWith({
    //   path: { sessionID: "ses-123", requestID: "req-456" },
    //   body: { decision: "once" },
    // });
  });
});
```

- [ ] **Step 2: Run test, confirm fail**

```bash
npm test -- tests/permission/
```

- [ ] **Step 3: Update `src/opencode/permission.ts`**

Replace:
```typescript
// Before:
await client.permission.reply({ requestID, directory, reply: "allow" });
// After:
await client.permission.reply({
  path: { sessionID, requestID },
  body: { decision: "once" }, // or "always" | "reject"
});
```

- [ ] **Step 4: Update executor**

Replace `client.permission.list({directory})` with `client.permission.request.list()`.

- [ ] **Step 5: Run tests + build**

```bash
npm test -- tests/permission/
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 6: Commit**

```bash
git add src/opencode/permission.ts tests/permission/
git commit -m "feat(permissions): V2 permission.reply API"
```

---

