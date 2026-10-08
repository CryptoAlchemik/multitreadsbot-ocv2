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

