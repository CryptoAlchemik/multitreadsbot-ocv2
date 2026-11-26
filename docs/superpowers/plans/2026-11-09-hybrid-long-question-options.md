# Hybrid Long-Answer Question Options Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve existing descriptive buttons for short choices and make every option fully readable in a numbered prompt list when any ordinary button display exceeds 60 characters, without changing option-index identity or answer semantics.

**Architecture:** Keep the change in question prompt and keyboard rendering in `src/bot/handlers/question.ts`. Derive the ordinary display texts with the existing icon, label, description, and 60-character formatting rules; activate whole-question hybrid rendering when any ordinary text exceeds the threshold. In hybrid mode append complete one-based option entries to the prompt and render numbered callback buttons whose callback payloads still carry the original zero-based option indices.

**Tech Stack:** TypeScript 5.x, Node.js 20+, grammY `InlineKeyboard`, Vitest, npm scripts (`build`, `lint`, `test`).

## Global Constraints

- Keep `MAX_BUTTON_LENGTH` at 60; it is an application formatting threshold, not an official Telegram Bot API maximum.
- Keep callback payloads in the form `question:select:<questionIndex>:<optionIndex>` and retain zero-based option indices as the sole selection identity.
- Do not change question schemas, answer serialization, callback protocol, state persistence, or OpenCode APIs.
- Preserve short-option message text, button text, and button layout exactly; do not add a numbered list when all ordinary button texts are at most 60 characters.
- If any ordinary option display text exceeds 60 characters, show every option in original order with complete label and description in a one-based numbered list, and use compact numbered buttons for all options.
- Keep selected-state indication on numbered controls without making the number ambiguous.
- Do not truncate list entries or add pagination/message splitting; follow existing Telegram question-message send/edit handling.
- Apply the same threshold and mapping to boolean option display strings; leave questions with no options and all custom-answer, cancel, skip, multi-select submit, progress, and detached-question behavior unchanged.
- Limit changes to question prompt/keyboard rendering and regression tests; no live Telegram send is required.
- Run `npm run build`, `npm run lint`, and `npm test` for final verification.

---

## File Map

- Modify `src/bot/handlers/question.ts`: format ordinary option display text once per rendering decision, append the complete numbered option list only in hybrid mode, and render numbered controls while preserving callback indices and selection marks.
- Modify `tests/bot/handlers/question.test.ts`: add regression coverage for unchanged short rendering, hybrid list completeness/order, selection index and submitted value mapping, and multi-select toggling/submission where this handler uses the same keyboard builder.

No production files beyond the handler and no test files beyond its existing test suite should be changed.

### Task 1: Pin short-choice rendering and hybrid prompt behavior with regression tests

**Files:**
- Modify: `tests/bot/handlers/question.test.ts`
- Production behavior under test: `src/bot/handlers/question.ts`

**Interfaces:**
- Consumes: `questionManager.startQuestions`, `showCurrentQuestion`, `handleQuestionCallback`, and the API/context test helpers already defined in this test file.
- Produces: assertions specifying that the existing short UI is byte-for-byte stable and that hybrid mode displays all complete options in order with numbered buttons.

- [ ] **Step 1: Add a short-choice unchanged-rendering test**

Use a short question whose existing button formatting is unambiguous, then assert the sent message text is exactly `Q1 1/1\n\nPick one`, with no option labels in the message, and assert the first two keyboard rows contain `Yes - accept` and `No - decline` with callbacks `question:select:0:0` and `question:select:0:1`. Assert the remaining action-button rows are unchanged by comparing their labels and callbacks to the existing localized custom and cancel labels from `t("question.button.custom")` and `t("question.button.cancel")`.

```typescript
it("keeps short option message and buttons unchanged", async () => {
  const api = createApi([701]);
  questionManager.startQuestions([QUESTION_ONE], "req-short-options");

  await showCurrentQuestion(api, 123, "global", null);

  const [text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];
  expect(text).toBe("Q1 1/1\n\nPick one");
  expect(options?.reply_markup).toMatchObject({
    inline_keyboard: [
      [{ text: "Yes - accept", callback_data: "question:select:0:0" }],
      [{ text: "No - decline", callback_data: "question:select:0:1" }],
      [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
      [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
    ],
  });
});
```

- [ ] **Step 2: Run the short-choice test and confirm it passes before changing production code**

Run: `npx vitest run tests/bot/handlers/question.test.ts -t "keeps short option message and buttons unchanged"`

Expected: PASS against current behavior; this records the compatibility baseline.

- [ ] **Step 3: Add a mixed short/long option rendering test**

Create a test-local question with two choices: a short choice (`Short`, description `brief`) and a long choice whose combined ordinary display text exceeds 60 characters, with a long description. Assert the sent question message ends with a one-based list containing both options in their original order and their full label and description, including the long description past character 60. Assert every option callback row is compact and numbered (`1`, `2`), with callbacks still `question:select:0:0` and `question:select:0:1`; assert the message retains its existing header/question text and does not truncate the list entry.

```typescript
it("lists every full option and numbers all controls when one display is long", async () => {
  const longLabel = "A long option label that exceeds the ordinary button display threshold";
  const longDescription = "Full explanatory description that must remain visible after the label";
  const question: Question = {
    header: "Long choices",
    question: "Choose carefully",
    options: [
      { label: "Short", description: "brief" },
      { label: longLabel, description: longDescription },
    ],
  };
  const api = createApi([702]);
  questionManager.startQuestions([question], "req-long-options");

  await showCurrentQuestion(api, 123, "global", null);

  const [text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];
  expect(text).toBe(
    `Long choices 1/1\n\nChoose carefully\n\n1. Short - brief\n2. ${longLabel} - ${longDescription}`,
  );
  expect(options?.reply_markup).toMatchObject({
    inline_keyboard: [
      [{ text: "1", callback_data: "question:select:0:0" }],
      [{ text: "2", callback_data: "question:select:0:1" }],
      [{ text: t("question.button.custom"), callback_data: "question:custom:0" }],
      [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
    ],
  });
});
```

- [ ] **Step 4: Run the hybrid rendering test and confirm it fails for the intended reason**

Run: `npx vitest run tests/bot/handlers/question.test.ts -t "lists every full option and numbers all controls when one display is long"`

Expected: FAIL because the current message lacks the option list and the keyboard uses truncated descriptive labels, not because setup or mocks fail.

### Task 2: Implement hybrid rendering and prove callback/value compatibility

**Files:**
- Modify: `src/bot/handlers/question.ts`
- Modify: `tests/bot/handlers/question.test.ts`

**Interfaces:**
- Consumes: test cases established in Task 1; the existing `Question`, option `{ label, description, value }` fields, `questionManager` selected-option indices, and callback protocol.
- Produces: an internal rendering path that selects ordinary versus hybrid output; hybrid callbacks remain `question:select:<currentQuestionIndex>:<zeroBasedOptionIndex>` and leave answer handling unchanged.

- [ ] **Step 1: Add callback regression coverage before implementation**

For a long-option value-protocol question, click `question:select:0:1` using the button's message ID and assert the question manager advances exactly as before and the final `client.session.form.reply` call contains the original option value under the question key. Use the existing mocks (`mocked.formReplyMock`, `mocked.getClientForServerMock`) and a question with `protocol: "value"`, `type: "string"`, `key`, and option values. Keep the long option as index 1 so this test directly proves visible number 2 maps to zero-based index 1. Verify the form reply answer equals the long option's `value`, not its displayed number, and do not change callback strings.

```typescript
it("maps numbered long option 2 to its existing index and submitted value", async () => {
  const question: Question = {
    header: "Long value",
    question: "Choose a value",
    protocol: "value",
    type: "string",
    key: "choice",
    required: true,
    options: [
      { label: "Short", description: "brief", value: "short-value" },
      {
        label: "A long option label that exceeds the ordinary button display threshold",
        description: "Full explanatory description that must remain visible after the label",
        value: "original-long-value",
      },
    ],
  };
  const api = createApi([703]);
  questionManager.startQuestions([question], "req-long-value", "global", ORIGINATING_ROUTE);
  await showCurrentQuestion(api, 123, "global", null);

  await handleQuestionCallback(
    createCallbackContext("question:select:0:1", 703, api),
  );

  expect(mocked.formReplyMock).toHaveBeenCalledWith(
    { sessionID: "session-origin", formID: "req-long-value", answer: { choice: "original-long-value" } },
    expect.anything(),
  );
});
```

`startQuestions` accepts `sessionRoute` as its fourth parameter; supply `ORIGINATING_ROUTE` there so the existing form-reply test harness routes the response without a new test-only production interface.

- [ ] **Step 2: Run callback regression test and confirm the test setup is valid**

Run: `npx vitest run tests/bot/handlers/question.test.ts -t "maps numbered long option 2 to its existing index and submitted value"`

Expected before implementation: FAIL due to current truncated rendering only if the test also asserts hybrid button/message presentation; the value mapping portion should demonstrate current callback semantics. Keep the test focused so setup and existing index/value behavior can be distinguished from the missing presentation behavior.

- [ ] **Step 3: Implement one shared ordinary display-text calculation and hybrid-mode decision**

In `src/bot/handlers/question.ts`, refactor the option formatting so it first computes ordinary display text with the same existing rules: selected icon prefix, label, description appended only when the icon is empty, then truncation at 60 characters with `...`. Use those unmodified ordinary strings to decide hybrid mode (`some(text.length > MAX_BUTTON_LENGTH)`). Preserve current output exactly when false. When true, render an ordered numbered list from full option data, including description regardless of selected state, and render each option button as its one-based number plus an unambiguous selected marker when selected. Keep callback payload indices unchanged. Ensure both `formatQuestionText` use sites and keyboard builder receive the same current options and selected state so initial send and edit/detached updates remain consistent. Do not change answer parsing or submission code.

Expected implementation shape (adapt names to local style, retain exact behavior):

```typescript
const options = question.type === "boolean" ? BOOLEAN_OPTIONS : question.options;
const ordinaryButtonTexts = options.map((option, index) =>
  formatButtonText(option.label, option.description, selectedOptions.has(index) ? "✅ " : ""),
);
const useNumberedOptions = ordinaryButtonTexts.some((text) => text.length > MAX_BUTTON_LENGTH);
const optionList = useNumberedOptions
  ? options.map((option, index) => `${index + 1}. ${option.label}${option.description ? ` - ${option.description}` : ""}`).join("\n")
  : "";
```

Pass `optionList` into the question-text formatting path or compose it there from the same selected option set; preserve the exact original message string in the false branch. In hybrid keyboard mode use `String(index + 1)` for unselected buttons and an explicit checkmark-prefixed/suffixed selected form (for example, `✅ 1`) while leaving callback data untouched. Avoid building hybrid output when there are no options.

- [ ] **Step 4: Run the focused rendering and callback regression tests**

Run: `npx vitest run tests/bot/handlers/question.test.ts -t "keeps short option message and buttons unchanged|lists every full option and numbers all controls when one display is long|maps numbered long option 2 to its existing index and submitted value"`

Expected: PASS; short rendering is unchanged, long list includes full labels/descriptions in order, numbered controls preserve zero-based callback data, and form reply receives the original value.

### Task 3: Cover selected state, multi-select, and boolean threshold behavior

**Files:**
- Modify: `tests/bot/handlers/question.test.ts`
- Modify if needed: `src/bot/handlers/question.ts`

**Interfaces:**
- Consumes: Task 2 hybrid rendering decision and existing callback/submit flow.
- Produces: regressions proving the shared renderer maintains selection marks and index/value behavior for multiple and boolean options.

- [ ] **Step 1: Add a multi-select hybrid regression test**

Create a multi-select value question containing one short and one long option with values. Show it, invoke numbered callbacks for indices 1 and 0 on the same active message, and assert selection state is exactly `new Set([0, 1])`. Submit with `question:submit:0`; assert the form reply contains the original selected option values in the existing manager iteration order (0 then 1), and the message edit after each toggle keeps numbered buttons with selected indication that does not obscure their numbers.

```typescript
it("toggles numbered multi-select options by index and submits original values", async () => {
  const question: Question = {
    header: "Multi long",
    question: "Choose all that apply",
    protocol: "value",
    type: "multiselect",
    key: "choices",
    required: true,
    multiple: true,
    options: [
      { label: "First", description: "short", value: "first-value" },
      {
        label: "Second option with a label long enough to exceed sixty characters in ordinary display",
        description: "Full second description",
        value: "second-value",
      },
    ],
  };
  const api = createApi([704]);
  questionManager.startQuestions([question], "req-multi-long", "global", ORIGINATING_ROUTE);
  await showCurrentQuestion(api, 123, "global", null);

  await handleQuestionCallback(createCallbackContext("question:select:0:1", 704, api));
  await handleQuestionCallback(createCallbackContext("question:select:0:0", 704, api));

  expect(questionManager.getSelectedOptions(0)).toEqual(new Set([0, 1]));
  expect(questionManager.getCurrentIndex()).toBe(0);
  await handleQuestionCallback(createCallbackContext("question:submit:0", 704, api));

  expect(mocked.formReplyMock).toHaveBeenCalledWith(
    { sessionID: "session-origin", formID: "req-multi-long", answer: { choices: ["first-value", "second-value"] } },
    expect.anything(),
  );
});
```

- [ ] **Step 2: Run the multi-select test before implementation adjustments**

Run: `npx vitest run tests/bot/handlers/question.test.ts -t "toggles numbered multi-select options by index and submits original values"`

Expected: FAIL while numbered hybrid labels/list are absent; the callback and selected-value assertions should identify any accidental semantic change.

- [ ] **Step 3: Add boolean long-display regression coverage**

Use the handler's existing boolean labels (`✅ True` and `❌ False`) and assert that a question with those ordinary texts at or under 60 stays in ordinary mode. Also assert the tested threshold derives from the actual ordinary strings rather than a special boolean branch by checking the unchanged boolean controls and their existing indices and verifying selection still stores the existing `true`/`false` form answer. Do not change the built-in boolean labels to manufacture a long string; this spec requires the actual displayed boolean texts to use the same rule.

```typescript
it("keeps boolean options on the ordinary path when their displayed texts are short", async () => {
  const question: Question = {
    header: "Boolean",
    question: "Continue?",
    protocol: "value",
    type: "boolean",
    key: "continue",
    required: true,
    options: [],
  };
  const api = createApi([705]);
  questionManager.startQuestions([question], "req-boolean-short");

  await showCurrentQuestion(api, 123, "global", null);
  const [text, options] = vi.mocked(api.sendMessage).mock.calls[0] ?? [];

  expect(text).toBe("Boolean 1/1\n\nContinue?");
  expect(options?.reply_markup).toMatchObject({
    inline_keyboard: [
      [{ text: "✅ True", callback_data: "question:select:0:0" }],
      [{ text: "❌ False", callback_data: "question:select:0:1" }],
      [{ text: t("question.button.skip"), callback_data: "question:skip:0" }],
      [{ text: t("question.button.cancel"), callback_data: "question:cancel:0" }],
    ],
  });
});
```

- [ ] **Step 4: Run the question-handler suite**

Run: `npx vitest run tests/bot/handlers/question.test.ts`

Expected: PASS, including all existing interaction, cancel, skip, detached, progress, and custom-answer tests plus the new cases.

### Task 4: Final quality checks and scope verification

**Files:**
- Verify only: `src/bot/handlers/question.ts`, `tests/bot/handlers/question.test.ts`

**Interfaces:**
- Consumes: completed tasks and the approved spec at `docs/superpowers/specs/2026-11-09-hybrid-long-question-options-design.md`.
- Produces: verified build, lint, tests, and diff constrained to rendering plus regression coverage.

- [ ] **Step 1: Run the production build**

Run: `npm run build`

Expected: exit code 0; TypeScript compilation and build-info generation complete without errors.

- [ ] **Step 2: Run lint**

Run: `npm run lint`

Expected: exit code 0 with no ESLint/format violations.

- [ ] **Step 3: Run the complete test suite**

Run: `npm test`

Expected: exit code 0 and all Vitest tests pass.

- [ ] **Step 4: Inspect the final diff scope**

Run: `git diff --check && git status --short && git diff -- src/bot/handlers/question.ts tests/bot/handlers/question.test.ts`

Expected: `git diff --check` succeeds; only the handler and its test suite contain implementation changes; no changes touch callback formats, question schemas, answer serialization, manager state, localization, Telegram message splitting, OpenCode APIs, or unrelated repository files.

## Self-Review Against the Approved Spec

- **Short choices:** Task 1 pins exact original prompt text, descriptive labels, callback rows, and unchanged action controls; Task 2 preserves the false/hybrid-off rendering path.
- **Long and mixed choices:** Tasks 1–2 require every choice to appear in original order with full label and description, including short choices in a mixed set, and compact numbered buttons for every option.
- **Numbering and identity:** Tasks 2–3 preserve zero-based callback option indices while list/buttons use one-based human numbering; callback tests verify the original submitted value.
- **Descriptions and truncation:** Hybrid list assertions include complete descriptions beyond the button threshold; no pagination or truncation is introduced.
- **Boolean and no-option behavior:** Task 3 exercises the actual built-in boolean texts with the common threshold path; no-option rendering remains covered by the unchanged branch in the implementation, with existing suite tests guarding current behavior.
- **Multi-select and state indication:** Task 3 verifies toggles, selected indices, visible numbered controls, and unchanged submitted values; selected marker must not obscure the number.
- **Unchanged flows and protocol:** Tasks 2–4 keep custom-answer, cancel, skip, progress, detached behavior, answer parsing, form protocol, and callback payload shape untouched; full handler suite verifies regressions.
- **Verification:** Task 4 runs the required build, lint, full tests, and diff-scope checks. No live Telegram send is required.

## Plan Review Notes

- No spec requirement is intentionally omitted.
- No plan step uses a placeholder or asks the implementer to infer an unspecified behavior.
- The tests pass `ORIGINATING_ROUTE` through the existing fourth `startQuestions` parameter; no manager API or production interface changes are needed.
- Reconcile the exact expected `grammY` keyboard serialization with the existing Vitest assertions when implementing; the stated row/text/callback expectations are the contract, independent of incidental object properties.
