## Task 1: V2 client factory + singleton provider

**Files:**
- Modify: `src/opencode/client.ts`
- Modify: `src/server/client-scope.ts`

**Produces:**
- `makeOpenCodeClient(baseUrl: string): OpenCodeClientV2` — singleton factory
- `OpenCodeClient` type alias for the V2 client instance

- [ ] **Step 1: Write failing type test**

Create `tests/opencode/client.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { makeOpenCodeClient } from "../../src/opencode/client.js";

describe("makeOpenCodeClient", () => {
  it("returns the same instance for the same URL", () => {
    const a = makeOpenCodeClient("http://localhost:4096");
    const b = makeOpenCodeClient("http://localhost:4096");
    expect(a).toBe(b);
  });

  it("returns different instances for different URLs", () => {
    const a = makeOpenCodeClient("http://localhost:4096");
    const b = makeOpenCodeClient("http://localhost:4097");
    expect(a).not.toBe(b);
  });
});
```

- [ ] **Step 2: Run test, confirm it fails**

```bash
npm test -- tests/opencode/client.test.ts
```

- [ ] **Step 3: Rewrite `src/opencode/client.ts`**

```typescript
import { OpenCode } from "@opencode/client";

type OpenCodeClientV2 = ReturnType<typeof OpenCode.make>;

const clientCache = new Map<string, OpenCodeClientV2>();

export function makeOpenCodeClient(baseUrl: string): OpenCodeClientV2 {
  const cached = clientCache.get(baseUrl);
  if (cached) return cached;
  const client = OpenCode.make({ baseUrl });
  clientCache.set(baseUrl, client);
  return client;
}

export type { OpenCodeClientV2 };
```

- [ ] **Step 4: Update `src/server/client-scope.ts`**

Replace `OpenCodeClient = typeof opencodeClient` with:
```typescript
import type { OpenCodeClientV2 } from "../opencode/client.js";
export type OpenCodeClient = OpenCodeClientV2;
```

Remove any `createOpencodeClient` / `undici` imports.

- [ ] **Step 5: Run test, confirm it passes**

```bash
npm test -- tests/opencode/client.test.ts
```

- [ ] **Step 6: Build check**

```bash
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 7: Commit**

```bash
git add src/opencode/client.ts src/server/client-scope.ts tests/opencode/client.test.ts
git commit -m "feat(client): V2 singleton client factory"
```

---

