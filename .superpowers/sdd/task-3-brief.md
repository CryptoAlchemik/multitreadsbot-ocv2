## Task 3: health, projects, session-list API

**Files:**
- Modify: `src/opencode/availability.ts`
- Modify: `src/opencode/status.ts`
- Modify: `src/opencode/project/manager.ts`
- Modify: `src/opencode/session/sessions.ts`

**Consumes:** `makeOpenCodeClient` from Task 1, `LocationRef` from Task 2.

**Changes:**
- `client.global.health()` → `client.server.info()` (throws on failure)
- `client.project.list()` → same name, new response shape (projects array)
- `client.session.list({...})` → cursor pagination, `{ data, cursor }` response
- `client.session.status(...)` → `client.session.active()` (returns active session ID or null)

- [ ] **Step 1: Write tests for health check**

Create `tests/opencode/availability.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("checkAvailability", () => {
  it("returns true when server.info() succeeds", async () => {
    const client = { server: { info: vi.fn().mockResolvedValue({ version: "2.0" }) } } as any;
    const { checkAvailability } = await import("../../src/opencode/availability.js");
    // adapt test to actual function signature
    expect(await checkAvailability(client)).toBe(true);
  });

  it("returns false when server.info() throws", async () => {
    const client = { server: { info: vi.fn().mockRejectedValue(new Error("offline")) } } as any;
    const { checkAvailability } = await import("../../src/opencode/availability.js");
    expect(await checkAvailability(client)).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests, confirm they fail**

```bash
npm test -- tests/opencode/availability.test.ts
```

- [ ] **Step 3: Update `src/opencode/availability.ts`**

Replace `client.global.health()` with:
```typescript
try {
  await client.server.info();
  return true;
} catch {
  return false;
}
```

- [ ] **Step 4: Update `src/opencode/project/manager.ts`**

Update `project.list()` call to handle new response shape. V2 returns array directly or `{ data: Project[] }` — check actual type and destructure accordingly. Remove `{ data }` destructuring if V2 returns directly.

- [ ] **Step 5: Update `src/opencode/session/sessions.ts`**

Replace `session.list({ directory, limit, roots })` with cursor-based pagination:
```typescript
const result = await client.session.list({ location });
const sessions = result.data; // cursor pagination, no limit param
```

- [ ] **Step 6: Update `src/opencode/status.ts`**

Replace `client.global.health()` → `client.server.info()` and `client.session.status(...)` → `client.session.active()`.

- [ ] **Step 7: Run tests**

```bash
npm test -- tests/opencode/availability.test.ts
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 8: Commit**

```bash
git add src/opencode/availability.ts src/opencode/status.ts src/opencode/project/manager.ts src/opencode/session/sessions.ts tests/opencode/availability.test.ts
git commit -m "feat(api): V2 health/projects/sessions API"
```

---

