# Hybrid Long-Answer Question Options — Design Spec

Date: 2026-11-09  
Status: Proposed (design only; no production code)  
Scope: Telegram question prompts in `multitreadsbot-ocv2`.

## Goal

Keep concise question choices as ordinary descriptive inline buttons. For choices whose displayed button text would exceed the bot's existing 60-character formatter limit, show the full option text in the question message as a numbered list and provide compact numbered buttons. Choosing a numbered button must select the same option index as before, so the answer submitted to OpenCode remains the selected option's existing value/label according to the current question protocol.

## Current behavior and constraints

- `src/bot/handlers/question.ts` builds the question prompt and inline keyboard.
- `MAX_BUTTON_LENGTH` is 60 characters. `formatButtonText` may combine a label and description, then truncates excess text with an ellipsis.
- Each selection callback includes the question index and option index (`question:select:<questionIndex>:<optionIndex>`); the manager stores selected option indices. This is the stable identity and must remain unchanged.
- The official Telegram Bot API does not document a maximum inline-button text length. Client-side visual display varies. The 60-character value is an application formatting choice, not a Bot API guarantee.

## UX and behavior

1. Compute each option's ordinary display text using the existing label/description/icon formatting rules. If every such text is at most 60 characters, preserve the current UI exactly: no option list is added to the message, and buttons keep their existing text and layout.
2. If at least one option's ordinary display text exceeds 60 characters, use hybrid mode for the entire question: append/show all options in original order as a numbered list in the question message, with each option's full text (label and description when present) visible without the button truncation. Use compact numbered button labels (`1`, `2`, …) for options, retaining any current selected-state indication without making the number ambiguous.
3. Numbering is one-based for people; callback payloads continue to use the corresponding zero-based option index. The number shown on a button therefore maps directly to that list entry, and selection/submit semantics do not change.
4. Descriptions remain part of the full list entry even where they are currently omitted from a selected button label. Do not truncate long option text in the message. Telegram message-length handling must follow the existing question-message send/edit constraints; splitting or pagination is not introduced by this design.
5. Boolean options follow the same threshold and mapping rules based on the actual displayed boolean option texts. Questions without options retain their current message and keyboard behavior. Custom-answer, cancel, skip, multi-select submit, progress, and detached-question behavior remain unchanged.

## Alternatives considered

- **Keep truncating:** minimal, but long choices become indistinguishable or lose essential wording.
- **Always list and number every choice:** full clarity, but changes the currently compact experience for short choices.
- **Hybrid threshold (recommended):** preserves existing short-choice UX and makes long choices fully readable and selectable. It uses the existing 60-character policy as a deterministic threshold while making no claim that Telegram enforces that limit.

## Implementation boundary

This change is limited to question prompt text/keyboard rendering and regression coverage. It does not alter question schemas, answer serialization, callback protocol, state persistence, or OpenCode APIs. The option index remains the sole selection identity; visible numbering is presentation only.

## Acceptance criteria

- **Short options unchanged:** when all ordinary display texts are at most 60 characters, message text and button text/layout remain as before, and no numbered choice list is introduced.
- **Long options fully visible and selectable:** when any ordinary display text exceeds 60 characters, the question message contains every option in order with its complete label and description, and compact numbered controls can select each corresponding option.
- **Index/value regression safety:** selecting numbered choice N records the existing zero-based option index N−1 and yields the same existing submitted answer/value as selecting that option did before this UX change.
- **Regression tests cover both:** automated tests assert the unchanged short-option rendering and the long-option list, numbered controls, index mapping, and submitted answer behavior.

## Test plan

Extend the existing question-handler tests (currently `tests/bot/handlers/question.test.ts`) to cover:

1. A short-choice question: unchanged question message, original descriptive button text, no numbered list.
2. A mixed short/long question: hybrid mode activates for all choices; the message includes complete label and description for every option in original order; buttons are compact, numbered, and not truncated.
3. Selecting a numbered control: callback maps to the correct existing option index and submitted answer/value is unchanged, including a long option.
4. Multi-select if the same keyboard builder serves it: selecting numbered controls toggles the correct indices and submit preserves the selected values.

No live Telegram send is required for automated verification. The implementation should run the repository's standard build, lint, and test checks.

## Out of scope

- Changing the 60-character threshold or representing it as an official Telegram limit.
- Pagination, splitting a question into multiple messages, or changing Telegram's message limits.
- Reworking option order, custom answers, answer formats, localization policy, or callback payloads.
- Any source-code implementation in this design task.
