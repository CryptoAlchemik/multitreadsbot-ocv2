# Remote Topic Admin: All Commands Design

Base: `main` at `db5a72d` (v0.66.1). Branch: `feat/remote-admin-all-commands`.
Worktree: `/var/opt/multitreadsbot-ocv2-worktrees/remote-admin-all-commands`.

---

## 1. Problem Statement & Current Behavior

A forum topic created by `/remote_se` has a binding with `isRemote: true` (`src/bot/commands/remote_se_session.ts:116-127`, shape at `src/settings/manager.ts:88`). The central admin (`TELEGRAM_ALLOWED_USER_ID`, `config.telegram.allowedUserIds`) must be able to run every command from inside such a topic.

Static read of the code (no runtime execution) shows:

1. **Auth does not block the admin.** `src/bot/middleware/auth.ts:38-42` calls `next()` for any `userId` in `config.telegram.allowedUserIds`. The remote-topic restriction lives in the `isGroupUser` branch (`auth.ts:44-87`), which only runs for non-admin users. `remote_se.command_not_allowed` (`auth.ts:69-72`) therefore never fires for the admin.
2. **Global middleware does not block the admin.** The chain in `src/bot/index.ts:2220-2260` is: `authMiddleware` → `ensureGeneralTopicName` (General only) → `ensureCommandsInitialized` → `interactionGuardMiddleware` (`index.ts:2229`) → `scheduledOutputTopicMiddleware` (`index.ts:2230`, only for topics bound to a scheduled task, `scheduled-output-topic.ts:45`) → DM restriction (DM only).
3. **Per-command gates exist.** Five commands refuse to run outside the General topic. They refuse for everyone, including the admin, and they are the only real gaps (section 3).
4. **Remote-only logic does not restrict the admin.** `prompt.ts:920-921` (`canBypassConfirmation = topicBinding?.isRemote === true`) skips server confirmation for all users in a remote topic. `permission.ts:466-475` routes approvals to the origin General chat only when `approvalMode === "admin"`.
5. **Allowlists apply to members only.** `REMOTE_EXCLUDED_COMMANDS` (`src/bot/commands/constants.ts:53-76`) feeds `getRemoteSelectableCommandNames()` (`definitions.ts:96-101`), which only builds the wizard list of commands granted to remote members (`remote_se_wizard.ts:41,237`, `remote_se_callbacks.ts:197`). It is not read by any gate that runs for the admin.

### Doc claims

- `wiki/modules/servers-and-onboarding.md:88` and `wiki/docs/readme-and-commands.md:110` say admin/infra commands are blocked for remote members. This is correct for members and does not say the admin is blocked. Both need an explicit admin statement.
- `docs/MULTI_SERVER.md:290` already states that `TELEGRAM_ALLOWED_USER_ID` "remains the administrator for all scopes". It needs a command-scope clarification, not a correction.
- `README.md:404-408` describes member allowlists only. It needs one sentence about the admin.
- `wiki/modules/servers-and-onboarding.md:85` cites `src/bot/commands/remote-se.ts` (hyphen). The real file is `src/bot/commands/remote_se.ts` (underscore), so the path is misspelled, not removed. Fix it in the wiki follow-up.

---

## 2. Goal and Non-Goals

### Goal
The admin (userId in `config.telegram.allowedUserIds`) can run every command in `COMMAND_DEFINITIONS` from inside a remote topic, and each command acts on its normal target (server, project, or session of that topic).

### Scope decision (user)
"All commands": every entry in `definitions.ts`, including admin and infrastructure commands.

### Non-goals
- No change to what remote members may run. `allowedCommands`, `REMOTE_EXCLUDED_COMMANDS`, and `isRemoteCommandAllowed` keep their current behavior for non-admin users.
- No change to auth or secret handling. No token, password, or key is read, logged, or exposed by this work.
- No new cross-chat routing for the General-only commands (see decision D1).
- No new numeric limits (AGENTS.md "Numeric Limits" rule).

---

## 3. Classification Table

Every command in `COMMAND_DEFINITIONS` (`src/bot/commands/definitions.ts:24-69`, 44 entries). Status for the admin inside a non-General forum topic of a chat, with `isRemote: true`.

Legend: **works** = runs in the topic. **BLOCKED** = handler refuses. **works, server/global** = runs and acts on a server, the device, or a global scope, not on the topic chat.

| # | Command | Status | Evidence |
|---|---|---|---|
| 1 | `/status` | works | `index.ts:2297`; no topic gate |
| 2 | `/new` | **BLOCKED** (gap) | `new.ts:164-167` `isTopicScope` → `new.topic_only_in_general` |
| 3 | `/end` | works (report goes to remote General) | `end.ts:97-100` requires GROUP_TOPIC, passes; report `end.ts:142,163` posts to thread 1 of the same chat |
| 4 | `/abort` | works | `index.ts:2317`; no gate |
| 5 | `/activ_ses` | works | alias of `sessionsCommand` (`index.ts:2313`); General-only keyboard variant at `sessions-list.ts:34-39` only changes buttons |
| 6 | `/sessions` | works | same as 5 |
| 7 | `/last` | works | `index.ts:2298`; no gate |
| 8 | `/last_u` | works | `index.ts:2299`; no gate |
| 9 | `/tts` | works | `index.ts:2300`; `tts.ts` has no scope gate |
| 10 | `/toolview` | works | `toolview.ts:37-42`: General only chooses a project target; topic uses its own scope key |
| 11 | `/projects` | works | `projects.ts:59-67`: General-only filter of the list; topic sees the full list |
| 12 | `/worktree` | works | `worktree.ts:256-268`: General only pins the selection message |
| 13 | `/open` | works | `open.ts:787-801`: same as 12 |
| 14 | `/task` | works | `index.ts:2310`; no topic gate found (scheduled-output middleware only for bound scheduled topics) |
| 15 | `/tasklist` | works | `index.ts:2311`; no gate |
| 16 | `/rename` | works | `index.ts:2318`; no gate |
| 17 | `/goal` | works | `orchestration-goal.ts:44-62` branches on DM vs topic, no block |
| 18 | `/commands` | works in topic | `commands.ts:434-437` blocks only in General forum scope (`GROUP_GENERAL_PROMPTS_DISABLED`) |
| 19 | `/skills` | works | `index.ts:2322`; no gate |
| 20 | `/ls` | works | `index.ts:2323`; no gate |
| 21 | `/mcps` | works | `index.ts:2324`; no gate |
| 22 | `/servers` | works, server/global | `servers.ts:50-54`; scope only changes the label |
| 23 | `/server` | works, server/global | `servers.ts`/`server.ts`: scope-keyed state, no topic gate |
| 24 | `/server_del` | works, server/global | `server-delete.ts`: no scope gate |
| 25 | `/start_oc` | works, server/global | `opencode-start.ts:63-69`: remote stack availability uses chat/thread for the reply only |
| 26 | `/stop_oc` | works, server/global | `opencode-stop.ts:48-52`: same pattern |
| 27 | `/restart_oc` | works, server/global | `opencode-restart.ts:64`: same pattern |
| 28 | `/service` | works, server/global | `service.ts:69-77`: same pattern |
| 29 | `/remote_se` | **BLOCKED** (gap) | `remote_se_wizard.ts:126-130` → `remote_se.only_in_general` |
| 30 | `/devops` | works, server/global | `index.ts:2328-2347`; `getForumChatId` (`index.ts:301-303`) is the current supergroup; posts to DevOps topic |
| 31 | `/devops_guide` | works, server/global | same |
| 32 | `/devops_status` | works, server/global | same |
| 33 | `/devops_check` | works, server/global | same |
| 34 | `/devops_discover` | works, server/global | same |
| 35 | `/devops_tasks` | works, server/global | same |
| 36 | `/devops_sync` | works, server/global | same |
| 37 | `/devops_report` | works, server/global | same |
| 38 | `/quotas` | works, server/global | `quotas.ts:77-91`: no gate |
| 39 | `/whisper` | **BLOCKED** (gap) | `transcribe.ts:20-36` `isGeneralForumTopic` → `transcribe.wrong_place` |
| 40 | `/whisper_book` | **BLOCKED** (gap) | `whisper-book.ts:29-41` → `book.wrong_place` |
| 41 | `/whisper_model` | **BLOCKED** (gap) | `whisper-model.ts:63-66` → `stt.model.wrong_place` |
| 42 | `/orchestrator` | works, server/global | `orchestrator.ts:183-`: no topic gate; runtime chat from `index.ts:366` |
| 43 | `/subagents` | works | `subagents.ts:53-56` requires a topic, passes |
| 44 | `/help` | works | `index.ts:2296`; no gate |

Result: **39 work**, **5 blocked by design** (`/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`).

`/start` is in `DM_ALLOWED_COMMANDS` and handled by `startCommand` (`index.ts:2295`). It is not in `COMMAND_DEFINITIONS` and is out of scope for this table.

### Cross-cutting caveats (not command-specific)
- **Interaction guard (applies to the admin too).** `interactionGuardMiddleware` (`src/interaction/guard.ts:121-131`) blocks any command not in `state.allowedCommands` while an interaction is active in that scope. The admin is not exempt. This is existing behavior and is not remote-specific.
- **Output visibility.** `/servers`, `/service`, `/quotas`, `/devops_*`, `/orchestrator`, and `/start_oc` act on the central host, but their replies go to the remote topic. Remote members of that group can read them. See the risks in section 8.

### Real gaps
Five commands: `/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`. Each is blocked by a handler-level "must be in General" rule that applies to every user. None is caused by remote-specific logic. There is no gap in auth.

---

## 4. Design

### 4.1 Auth (no change)
`authMiddleware` already passes the admin through (`auth.ts:38-42`). Do not add remote-specific branches for the admin, and do not touch `isGroupUser`, `isRemoteCommandAllowed`, or `denyCallbackQuery`. Changing them would weaken the member restriction.

### 4.2 Five General-only gates (decision D1)

Recommended option, **D1-B (no code change, default)**. The five handlers already reply with a redirect text naming the General topic (`new.topic_only_in_general`, `remote_se.only_in_general`, `transcribe.wrong_place`, `book.wrong_place`, `stt.model.wrong_place`). The admin gets a clear message, and no state is created in the remote chat. This also avoids creating topics or sessions as side effects in a remote chat.

Alternative **D1-A (relax for admin)**: when `userId` is in `config.telegram.allowedUserIds` and `getTopicSessionBinding(chatId:threadId)?.isRemote === true`, run the handler against the binding's origin General (`originChatId`/`originThreadId`). Changes:
- `new.ts:164-172`: the topic check and the forum-General check.
- `remote_se_wizard.ts:126-130`: scope and origin source.
- `transcribe.ts:20-36`, `whisper-book.ts:29-41`, `whisper-model.ts:63-66`: `isGeneralForumTopic` / `isGeneralTopic` and its callers.
- A shared helper in `src/bot/scope.ts` (for example `resolveAdminRemoteOriginScope(ctx, userId)`) that returns the origin scope or null. It is called only from the five handlers above.

D1-A is more than the minimal change, creates cross-chat side effects (topics and sessions in the origin General), and needs its own design. **Recommendation: D1-B.** It needs explicit user sign-off because the user scope says "All commands" and D1-B means five commands reply with a redirect instead of running.

### 4.3 Remote-only paths
No change. `prompt.ts:920-921` and `permission.ts:466-475` are already admin-compatible. Do not gate them on user identity.

### 4.4 Documentation text
Add to the four doc locations (section 5) a sentence: "The central admin can run every command inside a remote topic. Commands that are General-only (`/new`, `/remote_se`, `/whisper`, `/whisper_book`, `/whisper_model`) reply with a redirect to General." (Adjust if D1-A is chosen.)

### 4.5 Files touched (D1-B)
- `tests/bot/middleware/auth.test.ts`: new admin cases (section 6).
- `tests/bot/commands/remote-admin-commands.test.ts` (new): command matrix.
- `docs/MULTI_SERVER.md`, `README.md` (feature branch).
- Wiki pages: post-release follow-up on `main` only (section 5).

No source file changes under D1-B. If D1-A is chosen, add the files in 4.2.

### 4.6 Repo rules
- New user-facing text (D1-A only) goes through i18n in `src/i18n/*`, with parity tests in `tests/i18n/`.
- Logging goes through `logger` only.
- No new numeric limits.
- Version: D1-B is `test`/`docs` only, so no bump (AGENTS.md). D1-A is `feat`, so a minor bump on merge.

---

## 5. Docs to Update

### Feature branch (this change)
1. `docs/MULTI_SERVER.md:290`: add that the admin can run all commands in remote topics and which five are General-only.
2. `README.md:404-408`: one sentence on admin scope in remote topics.

### Post-release wiki follow-up (on `main`, not in the feature branch)
Per repo rule (user instruction 2026-12-04), wiki changes are committed directly on `main` with only wiki paths staged, and no release:
3. `wiki/modules/servers-and-onboarding.md:83-88`: clarify that the admin is not restricted, and fix the stale path `src/bot/commands/remote-se.ts`.
4. `wiki/docs/readme-and-commands.md:110`: add the admin statement and the General-only list.

---

## 6. Tests (Vitest, `tests/` mirrors `src/`)

### Existing tests to extend
- `tests/bot/middleware/auth.test.ts`
  - `admin passes through in a remote topic without a binding check`: mock `config.telegram.allowedUserIds = [ADMIN]`; `getTopicSessionBindings` returns a binding with `isRemote: true` and `allowedCommands: ["status"]`; send `/service` from admin in that topic; assert `next` called, `ctx.reply` not called with `remote_se.command_not_allowed`.
  - `member remote restriction unchanged`: non-admin with `allowedUserIds` including member id, `/service` in the same topic; assert reply `remote_se.command_not_allowed` and `next` not called.
- `tests/bot/commands/new.test.ts`
  - `admin in remote topic receives new.topic_only_in_general (D1-B pin)`.
- `tests/bot/commands/remote_se.test.ts` and `remote_se_permissions.test.ts`
  - `remoteSeCommand replies remote_se.only_in_general from a remote topic (D1-B pin)`.
- `tests/bot/commands/whisper-model.test.ts`, `transcribe.test.ts`, `tests/bot/whisper-book.test.ts`
  - `admin in remote topic gets the existing wrong_place reply (D1-B pin)`.

### New test file
`tests/bot/commands/remote-admin-commands.test.ts`
- Arrange: admin id; a remote topic binding (`chatId: -100123`, `threadId: 42`, `isRemote: true`); `ctx` with `chat.type: "supergroup"`, `is_forum: true`, `message_thread_id: 42`.
- Mocks: `vi.mock("../../../src/settings/manager.js")` for bindings; `vi.mock("../../../src/server/client-scope.js")`; `vi.mock("../../../src/bot/commands/...")` per command. Use the same mocks as the existing `tests/bot/commands/*.test.ts` files.
- Test `admin matrix: every COMMAND_DEFINITIONS entry passes auth in a remote topic`: for each command, call `authMiddleware` with a text update `/<command>`; assert `next` called. Expected: 44 passes.
- Test `admin matrix: General-only commands are exactly the five D1 gaps`: run each handler stub with the remote topic context; assert the set of commands that reply with a General-only redirect equals `{new, remote_se, whisper, whisper_book, whisper_model}`.
- Test `definitions parity: getRemoteSelectableCommandNames unchanged`: snapshot of the 20-some member-selectable list (no change expected).

### Acceptance criteria (checkable)
1. `authMiddleware` calls `next()` for the admin in a remote topic for all 44 commands.
2. For a non-admin member in the same topic, `remote_se.command_not_allowed` is still sent for non-allowed commands, and `next()` is not called.
3. The General-only set (D1-B) is exactly the five commands above; each replies with its existing redirect key.
4. No change in `src/bot/middleware/auth.ts`, `src/bot/commands/constants.ts`, or `src/bot/commands/definitions.ts` (verified by `git diff main --stat`).
5. `npm run build`, `npm run lint`, and `npm test` pass in the worktree (run in cloud CI per AGENTS.md; local single-file runs only while developing).
6. Under D1-A only: new i18n keys exist in every locale file, and the parity test passes.

---

## 7. Rollout

Decide D1 first.

### If D1-B (recommended)
- Commit tests and docs on the feature branch (`test`/`docs`).
- No version bump: AGENTS.md says `docs`/`test` changes do not bump unless asked. The orchestrator's brief asked for a minor bump; that conflicts with the rule for a no-behavior-change change, so confirm with the user.
- If the user approves merge, integrate with `release.sh patch --direct` or skip the release. No runtime change means no restart is needed.

### If D1-A
1. From the worktree: `/var/opt/release-tools/scripts/release.sh minor --added "Admin can run all commands inside remote topics" --fixed "..."`. It runs build/lint/test under the lock, bumps, writes CHANGELOG, tags, and fast-forwards `main`. The scripts never push.
2. Restart the bot only after the merge and with the approved command (standing approval 2026-12-03 covers `ocv2-bot` only):
   `OPENCODE_STACK_SERVICES_CONFIG=/var/opt/opencode-stack-scripts/opencode-stack.services.repo.conf /var/opt/opencode-stack-scripts/opencode-stack.sh restart-service ocv2-bot`
3. Verify the running process: pidfile `/run/opencode-stack/ocv2-bot.pid` must point to cwd `/var/opt/multitreadsbot-ocv2`, and the version from `dist/build-info.json` must match the release.
4. Manual check in a test remote topic: admin runs `/status` and `/servers`; a member runs a disallowed command and gets `remote_se.command_not_allowed`.

### Rollback
- Pre-release: delete the feature branch and worktree (`git worktree remove`), no effect on `main`.
- Post-release (D1-A): `git revert -m 1 <merge-commit>` on `main` (or revert the commits), then run `release.sh patch` from a fresh worktree, then restart `ocv2-bot` with the command above. Do not force-push.
- Wiki follow-up: `git revert` of the wiki commit on `main`, wiki paths only.

---

## 8. Open Risks

1. **Output leakage to remote members (highest).** Admin commands like `/servers`, `/service`, `/quotas`, `/devops_*`, `/start_oc` post central-host data into a topic that remote members can read. Members cannot invoke them, but they can see the replies. Mitigation options: keep admin-only output routed to the admin's General (needs a decision) or accept and document. This is the biggest open decision.
2. **Interaction guard.** The admin cannot run a command while another interaction is active in that scope (`guard.ts:121-131`). This is pre-existing and not remote-specific, but it may surprise the admin.
3. **`/end` in a remote topic** posts the report to the remote chat General (`end.ts:142`). Expected, but the admin may not expect it.
4. **Pre-existing `canBypassConfirmation`.** `prompt.ts:920` skips server confirmation for any user in a remote topic. Not changed here, but it is relevant to "admin commands in remote topics" and should be reviewed separately.
5. **Static classification.** The table is from reading the code and grep, not a live run. The matrix test in section 6 is the runtime check. Commands with no direct gate found (for example `/goal`, `/orchestrator`, `/devops_*`) still need a live test.
6. **Doc drift.** The wiki cites `remote-se.ts` (hyphen); the real file is `remote_se.ts`. Fix with the wiki follow-up.
7. **Version rule conflict.** The brief asks for a minor release. D1-B is docs/test only, which AGENTS.md says does not bump. The user must confirm.
8. **Decision D1 is open.** D1-B is recommended. D1-A changes five handlers and adds cross-chat side effects. Neither has been approved by the user.
