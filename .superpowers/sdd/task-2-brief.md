## Task 2: V2 internal types + location helpers

**Files:**
- Create: `src/opencode/types.ts`

**Produces:**
- `type LocationRef = { directory: string; workspace?: string }`
- `function locationFromSession(session: SessionInfo): LocationRef`
- `function locationParam(ref: LocationRef): { location: LocationRef }`

- [ ] **Step 1: Write failing test**

Create `tests/opencode/types.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { locationFromSession, locationParam } from "../../src/opencode/types.js";

describe("locationFromSession", () => {
  it("extracts directory from session location", () => {
    const session = { location: { directory: "/home/user/project", workspace: undefined } } as any;
    expect(locationFromSession(session)).toEqual({ directory: "/home/user/project" });
  });
});

describe("locationParam", () => {
  it("wraps a location ref for API calls", () => {
    const ref = { directory: "/home/user/project" };
    expect(locationParam(ref)).toEqual({ location: ref });
  });
});
```

- [ ] **Step 2: Run test, confirm it fails**

```bash
npm test -- tests/opencode/types.test.ts
```

- [ ] **Step 3: Create `src/opencode/types.ts`**

```typescript
import type { Session } from "@opencode/client";

export type LocationRef = {
  directory: string;
  workspace?: string;
};

export type SessionInfo = Session.Info;
export type MessageInfo = Session.Message;

export function locationFromSession(session: SessionInfo): LocationRef {
  return {
    directory: session.location.directory,
    workspace: session.location.workspace,
  };
}

export function locationParam(ref: LocationRef): { location: LocationRef } {
  return { location: ref };
}
```

(Adjust the `Session` import path to the actual V2 export — check `@opencode/client` types at runtime.)

- [ ] **Step 4: Run test, confirm it passes**

```bash
npm test -- tests/opencode/types.test.ts
```

- [ ] **Step 5: Commit**

```bash
git add src/opencode/types.ts tests/opencode/types.test.ts
git commit -m "feat(types): V2 location helpers"
```

---

