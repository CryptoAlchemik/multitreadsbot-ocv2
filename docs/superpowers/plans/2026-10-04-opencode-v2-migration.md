# OpenCode V2 Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate the Telegram bot from OpenCode SDK V1 (`@opencode-ai/sdk`) to V2 (`@opencode/client`) — a full API contract replacement with zero V1 fallback.

**Architecture:** Replace the V1 SDK package and client factory with the V2 `@opencode/client`, rewrite all 55 call sites to the new method signatures and response shapes, replace the per-directory SSE worker model with a single global-stream subscriber per server, replace the questions system with V2 forms, and update all tests to match the new API.

**Tech Stack:** TypeScript 5.x, Node 20+, `@opencode/client ^2.0.22`, grammY, vitest.

## Global Constraints

- Target: `@opencode/client ^2.0.22` only — no V1 fallback, no dual-SDK support.
- V2 client construction: `OpenCode.make({ baseUrl, headers, fetch })` from `@opencode/client`.
- V2 client returns values directly and throws typed errors — wrap all calls in try/catch.
- V2 SSE: single global subscriber per server (`client.event.subscribe()`, no directory param).
- Session list uses cursor pagination; no limit+slice shortcut.
- `SessionInfo` has no `directory` field — derive directory from `session.location`.
- `session.remove` replaces `session.delete`.
- `session.interrupt` replaces `session.abort`.
- `session.prompt` is fire-and-forget (returns `SessionInboxUser`).
- Forms replace questions — answer map `{[fieldKey]: value}` via `session.form.reply`.
- Permission reply: `client.permission.reply({sessionID, requestID, decision})`.
- Model variants are `ModelVariant[]` array (not object map).
- Deduplicate events by `durable.seq`.
- All code in English; user-facing messages via i18n.
- No raw `console.log` — use `logger` from `src/utils/logger.ts`.
- TypeScript strict mode; no `any`, no `@ts-ignore`.
- Run `npm run build && npm run lint && npm test` after each task to verify no regressions.

---

## File Map

### New/replaced files
- `src/opencode/client.ts` — V2 client factory (singleton per server URL)
- `src/opencode/events.ts` — global SSE subscriber (one stream per server, filters by location)
- `src/opencode/types.ts` — shared V2 type aliases (Location, SessionInfo, MessageInfo, etc.)
- `src/opencode/form-manager.ts` — form lifecycle (replaces question manager)
- `src/server/client-scope.ts` — OpenCodeClient type, scope helpers

### Modified files (selected)
- `package.json` — swap `@opencode-ai/sdk` → `@opencode/client`
- `src/opencode/availability.ts` — `client.global.health()` → `client.server.info()`
- `src/opencode/status.ts` — health + project + session active calls
- `src/opencode/project/manager.ts` — `project.list()` response shape
- `src/opencode/session/prompt.ts` — `session.prompt`, `session.active`
- `src/opencode/session/new.ts` — `session.create`, `session.get`
- `src/opencode/session/sessions.ts` — `session.list` (cursor pagination)
- `src/opencode/session/abort.ts` — `session.interrupt`
- `src/opencode/session/rename.ts` — `session.update`, `session.get`
- `src/opencode/session/end.ts` — `session.update`
- `src/opencode/session/history.ts` — `message.list`
- `src/opencode/session/context.ts` — `session.compact`
- `src/opencode/session/commands.ts` — `session.command`, `session.active`
- `src/opencode/model/manager.ts` — `model.list` + `provider.list`
- `src/opencode/variant/manager.ts` — `ModelVariant[]` array
- `src/opencode/agent/manager.ts` — `agent.list`
- `src/opencode/pinned/manager.ts` — `message.list`, `session.diff`, model list
- `src/opencode/question.ts` → rewritten as form handler
- `src/opencode/permission.ts` — `permission.reply` new signature
- `src/opencode/mcps.ts` — `mcp.list`, `mcp.connect`, `mcp.disconnect`
- `src/opencode/skills.ts` — `command.list({location})`
- `src/opencode/commands.ts` (executor) — `session.active`, `form.list`, `permission.request.list`
- `src/bot/handlers/question.ts` — updated for forms
- `src/summary/aggregator.ts` — V2 event types
- `tests/` — all affected test files

---

## Task 0: Branch setup + npm ci + baseline

**Files:**
- Modify: `package.json`
- Run: `npm ci`, `npm run build`, `npm test`

- [ ] **Step 1: Create migration branch**

```bash
cd /root/.local/share/opencode/worktree/9b0d5ef3d6c88e1207c4862deb2adf8359268027/lively-otter
git checkout -b feat/opencode-v2-migration
```

- [ ] **Step 2: Install existing dependencies**

```bash
npm ci
```

- [ ] **Step 3: Record baseline build status**

```bash
npm run build 2>&1 | tail -30
```

- [ ] **Step 4: Record baseline test status**

```bash
npm test 2>&1 | tail -30
```

- [ ] **Step 5: Swap SDK package**

In `package.json`, replace:
```json
"@opencode-ai/sdk": "^1.1.21"
```
with:
```json
"@opencode/client": "^2.0.22"
```

- [ ] **Step 6: Install new SDK**

```bash
npm install
```

Expected: `@opencode/client` installed, no peer-dep errors.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: swap @opencode-ai/sdk for @opencode/client v2"
```

---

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

## Task 8: V2 Forms (replaces questions)

**Files:**
- Rewrite: `src/opencode/question.ts` → `src/opencode/form.ts`
- Create: `src/opencode/form-manager.ts`
- Modify: `src/bot/handlers/question.ts` → `src/bot/handlers/form.ts`
- Modify: `tests/question/manager.test.ts` → `tests/form/manager.test.ts`
- Modify: `tests/bot/handlers/question.test.ts` → `tests/bot/handlers/form.test.ts`

**V2 form API:**
- `form.created` event → `client.session.form.list({sessionID})` to get form details
- `Form.Info`: `{ id, sessionID, fields: FormField[] }`
- `FormField` types: `string`, `number`, `integer`, `boolean`, `multiselect`, `external`
- Each field: `{ key, title, required, hidden, when?, ... type-specific constraints }`
- Reply: `client.session.form.reply({ path: { id: sessionID, formID }, body: { answer: {[key]: value} } })`
- Cancel: `client.session.form.cancel({ path: { id: sessionID, formID } })`
- Error types: `FormInvalidAnswerError` (400), `FormAlreadySettledError` (409)

- [ ] **Step 1: Write failing tests for form reply**

Create `tests/form/manager.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("FormManager", () => {
  it("replies to a string field form", async () => {
    const formReply = vi.fn().mockResolvedValue(undefined);
    const client = {
      session: { form: { reply: formReply, list: vi.fn().mockResolvedValue([]) } }
    } as any;
    // Test form reply with string field
    await someFormManager.reply(client, "ses-123", "form-456", { fieldKey: "answer" });
    expect(formReply).toHaveBeenCalledWith({
      path: { id: "ses-123", formID: "form-456" },
      body: { answer: { fieldKey: "answer" } },
    });
  });

  it("cancels a form", async () => {
    const formCancel = vi.fn().mockResolvedValue(undefined);
    const client = { session: { form: { cancel: formCancel } } } as any;
    await someFormManager.cancel(client, "ses-123", "form-456");
    expect(formCancel).toHaveBeenCalledWith({ path: { id: "ses-123", formID: "form-456" } });
  });
});
```

- [ ] **Step 2: Run tests, confirm they fail**

```bash
npm test -- tests/form/manager.test.ts
```

- [ ] **Step 3: Create `src/opencode/form-manager.ts`**

```typescript
import { logger } from "../utils/logger.js";
import type { OpenCodeClientV2 } from "./client.js";

export class FormManager {
  async getActiveForms(client: OpenCodeClientV2, sessionID: string) {
    return client.session.form.list({ path: { id: sessionID } });
  }

  async reply(
    client: OpenCodeClientV2,
    sessionID: string,
    formID: string,
    answer: Record<string, unknown>,
  ): Promise<void> {
    try {
      await client.session.form.reply({
        path: { id: sessionID, formID },
        body: { answer },
      });
    } catch (err) {
      logger.error("[FormManager] form.reply failed", { sessionID, formID, err });
      throw err;
    }
  }

  async cancel(client: OpenCodeClientV2, sessionID: string, formID: string): Promise<void> {
    try {
      await client.session.form.cancel({ path: { id: sessionID, formID } });
    } catch (err) {
      logger.error("[FormManager] form.cancel failed", { sessionID, formID, err });
      throw err;
    }
  }
}

export const formManager = new FormManager();
```

- [ ] **Step 4: Update bot question handler**

In `src/bot/handlers/question.ts` (or create `form.ts`), replace `client.question.reply` with `formManager.reply` and `client.question.reject` with `formManager.cancel`. Build Telegram keyboard from `Form.Info.fields` — one button per field.

- [ ] **Step 5: Update `src/opencode/commands.ts`** (executor)

Replace:
- `client.question.list({directory})` → `client.session.form.list({sessionID})`
- `client.question.reply(...)` → `formManager.reply(...)`
- `client.question.reject(...)` → `formManager.cancel(...)`

- [ ] **Step 6: Run tests + build**

```bash
npm test -- tests/form/
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 7: Commit**

```bash
git add src/opencode/form-manager.ts src/opencode/form.ts src/bot/handlers/form.ts tests/form/
git commit -m "feat(forms): V2 form system replaces questions"
```

---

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

## Task 10: Models, providers, agents, variants

**Files:**
- Modify: `src/opencode/model/manager.ts`
- Modify: `src/opencode/variant/manager.ts`
- Modify: `src/opencode/agent/manager.ts`
- Modify: `src/opencode/models.ts`

**V2 changes:**
- `config.providers()` removed → `client.model.list()` + `client.provider.list()`
- Models indexed by `modelID` (not `id`), `providerID` is separate field
- `model.variants` is `ModelVariant[]` array (not object map `{ [variantId]: ... }`)
- `agent.list({location?})` → `AgentInfo[]` with `mode: "subagent"|"primary"|"all"`
- Context limit: `ModelInfo.limit.context`

- [ ] **Step 1: Write failing tests for model list**

Create `tests/opencode/models.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";

describe("listModels", () => {
  it("returns models from model.list()", async () => {
    const modelList = vi.fn().mockResolvedValue([
      { modelID: "gpt-4o", providerID: "openai", limit: { context: 128000 } },
    ]);
    const client = { model: { list: modelList } } as any;
    // Test the list function returns expected shape
    expect(modelList).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Update `src/opencode/model/manager.ts`**

Replace `client.config.providers()` with:
```typescript
const models = await client.model.list();
const providers = await client.provider.list();
```

Update all field access: `model.id` → `model.modelID`, `model.contextLength` → `model.limit.context`.

- [ ] **Step 3: Update `src/opencode/variant/manager.ts`**

Replace variant object-map iteration with array iteration:
```typescript
// Before: Object.entries(model.variants ?? {})
// After:
const variants: ModelVariant[] = model.variants ?? [];
for (const variant of variants) {
  // variant.id, variant.settings, etc.
}
```

- [ ] **Step 4: Update `src/opencode/agent/manager.ts`**

Replace `client.app.agents({directory})` with `client.agent.list({location})`:
```typescript
const agents = await client.agent.list({ query: { location } });
// Filter by mode if needed: agent.mode === "primary"
```

- [ ] **Step 5: Run tests + build**

```bash
npm test -- tests/opencode/models.test.ts
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 6: Commit**

```bash
git add src/opencode/model/ src/opencode/variant/ src/opencode/agent/ src/opencode/models.ts tests/opencode/models.test.ts
git commit -m "feat(models): V2 model/provider/agent/variant API"
```

---

## Task 11: Commands, skills, MCP

**Files:**
- Modify: `src/opencode/session/commands.ts`
- Modify: `src/opencode/skills.ts`
- Modify: `src/opencode/mcps.ts`

**V2 changes:**
- `client.command.list({directory})` → `client.command.list({ query: { location } })`
- `client.session.command({sessionID, directory, command})` — verify exact V2 path/body shape
- `client.mcp.status({directory})` → `client.mcp.list()` + McpStatus discriminated union
- `client.mcp.connect({name, directory})` → `client.mcp.connect({ body: { server: name, location } })`
- `client.mcp.disconnect({name, directory})` → `client.mcp.disconnect({ body: { server: name, location } })`
- MCP `NeedsAuth` status → send special Telegram message (cannot provide API key via Telegram)

- [ ] **Step 1: Update `src/opencode/skills.ts`**

```typescript
// Before: client.command.list({ directory })
// After:
const commands = await client.command.list({ query: { location } });
```

- [ ] **Step 2: Update `src/opencode/mcps.ts`**

```typescript
// Before: client.mcp.status({ directory })
// After:
const mcpServers = await client.mcp.list();
// Status: Mcp.Status.Connected | Disabled | Failed | NeedsAuth | Pending

// Before: client.mcp.connect({ name, directory })
// After:
await client.mcp.connect({ body: { server: name, location } });

// For NeedsAuth:
if (server.status === Mcp.Status.NeedsAuth) {
  // Send message: cannot authorize via Telegram, use desktop client
}
```

- [ ] **Step 3: Update `src/opencode/session/commands.ts`**

Update `session.command` call to V2 signature — check actual V2 `Session.command` body shape in `@opencode/client` types.

- [ ] **Step 4: Run build**

```bash
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 5: Commit**

```bash
git add src/opencode/skills.ts src/opencode/mcps.ts src/opencode/session/commands.ts
git commit -m "feat(mcp,skills): V2 commands/skills/MCP API"
```

---

## Task 12: Compaction, rename, end, diff

**Files:**
- Modify: `src/opencode/session/context.ts`
- Modify: `src/opencode/session/rename.ts`
- Modify: `src/opencode/session/end.ts`
- Modify: `src/opencode/pinned/manager.ts` (diff)

**V2 changes:**
- `client.session.summarize({sessionID, directory, providerID, modelID})` → `client.session.compact({ path: { id: sessionID } })`
- Compaction is async — `session.compaction.ended` event confirms completion
- `session.diff({sessionID, directory})` → `session.diff({ path: { id: sessionID }, query: { location } })`
- `session.update(...)` new body shape for rename and end

- [ ] **Step 1: Update `src/opencode/session/context.ts`**

```typescript
// Before: client.session.summarize({ sessionID, directory, providerID, modelID })
// After:
await client.session.compact({ path: { id: sessionID } });
// Compaction is async — notify user that it started, confirm via session.compaction.ended event
```

- [ ] **Step 2: Update rename and end**

In `src/opencode/session/rename.ts` and `end.ts`, verify the `session.update` body shape for V2 and update accordingly.

- [ ] **Step 3: Update diff in `pinned/manager.ts`**

```typescript
// Before: client.session.diff({ sessionID, directory })
// After:
const diff = await client.session.diff({ path: { id: sessionID }, query: { location } });
```

- [ ] **Step 4: Run build**

```bash
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 5: Commit**

```bash
git add src/opencode/session/context.ts src/opencode/session/rename.ts src/opencode/session/end.ts src/opencode/pinned/manager.ts
git commit -m "feat(session): V2 compact/rename/end/diff API"
```

---

## Task 13: Scheduled tasks executor

**Files:**
- Modify: `src/opencode/schedule-parser.ts`
- Modify tests: `tests/scheduled-task/executor.test.ts`

**V2 changes:**
- `client.session.create` new location param
- `client.session.promptAsync` → `client.session.prompt`
- `client.session.delete` → `client.session.remove`
- `client.session.abort` → `client.session.interrupt`

- [ ] **Step 1: Update `src/opencode/schedule-parser.ts`**

Apply the same `session.create`, `session.prompt`, `session.remove`, `session.interrupt` changes.

- [ ] **Step 2: Update executor tests**

Update mocks in `tests/scheduled-task/executor.test.ts` to match V2 method names.

- [ ] **Step 3: Run tests + build**

```bash
npm test -- tests/scheduled-task/
npm run build 2>&1 | grep -E "error TS" | head -20
```

- [ ] **Step 4: Commit**

```bash
git add src/opencode/schedule-parser.ts tests/scheduled-task/
git commit -m "feat(scheduler): V2 API for scheduled task executor"
```

---

## Task 14: Full test suite + AGENTS.md update

**Files:**
- Update: all remaining failing tests
- Update: `AGENTS.md` (quick reference section)

- [ ] **Step 1: Run full test suite**

```bash
npm test 2>&1
```

- [ ] **Step 2: Fix remaining test failures**

For each failing test, update mocks and fixtures to match V2 API shape. Prioritize:
- `tests/opencode/events.test.ts` — V2 event types
- `tests/bot/` command tests — mock `client.session.active`, `client.server.info`, `client.model.list`

- [ ] **Step 3: Run full build**

```bash
npm run build
```

Expected: 0 TypeScript errors.

- [ ] **Step 4: Run lint**

```bash
npm run lint
```

Fix any lint issues.

- [ ] **Step 5: Update `AGENTS.md` quick reference**

Replace the V1 SDK quick reference block with V2:
```typescript
import { OpenCode } from "@opencode/client";

const client = OpenCode.make({ baseUrl: "http://localhost:4096" });

await client.server.info();

await client.project.list();

await client.session.list({ query: { location } });
await client.session.create({ body: { location, title: "My session" } });
await client.session.prompt({
  path: { id: "session-id" },
  body: { text: "Implement feature X" },
});
await client.session.interrupt({ path: { id: "session-id" } });
await client.session.remove({ path: { id: "session-id" } });

const stream = await client.event.subscribe();
for await (const event of stream) {
  // handle SSE event
}
```

- [ ] **Step 6: Final check**

```bash
npm run build && npm run lint && npm test
```

Expected: 0 errors, all tests passing.

- [ ] **Step 7: Commit**

```bash
git add AGENTS.md tests/
git commit -m "chore: update tests and AGENTS.md for V2 API"
```
