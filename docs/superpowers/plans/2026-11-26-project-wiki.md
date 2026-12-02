# Project Wiki Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Russian Docsify wiki that documents current bot features and the complete local OpenCode-to-bot SSH reverse-tunnel workflow.

**Architecture:** Keep wiki pages under `wiki/`, map pages to user-facing domains, and link to source files rather than duplicating low-level implementation. Add one Node built-ins-only checker exposed as `npm run check:wiki`; keep it out of `npm test` and add no executable Git hooks or dependencies.

**Tech Stack:** Markdown, Docsify CDN, Node.js built-in `fs`/`path`, existing npm scripts.

## Global Constraints

- Wiki pages are in Russian; identifiers, paths, commands, and environment variable names retain their original spelling.
- No API route change or tunnel flag; use `api.url` and `management.mode: "external"`; `management.mode: "tunnel"` remains unsupported.
- Windows and Linux local bootstrap instructions are in scope; macOS recipes are not claimed as supported.
- Reverse tunnel setup and OS recipes are guidance, not evidence of configured production infrastructure.
- Explicitly document that loopback `127.0.0.1` with external management is excluded by current `isRemoteServer()` monitoring classification.
- No dependencies, auto-hook install, `npm test` integration, production setup, publication, push, merge, release, or service changes.
- Preserve all unrelated changes; work only in `/var/opt/multitreadsbot-ocv2-worktrees/project-wiki` on `docs/project-wiki`.

---

## File Map

- `wiki/index.html`, `_sidebar.md`, `index.md`, `overview.md`, `pipeline.md`, `log.md`: Docsify UI, navigation, catalog, orientation, architecture flow, append-only audit.
- `wiki/raw/SOURCE-SNAPSHOT.md`: committed-source provenance and scope.
- `wiki/modules/*.md`: feature reference pages tied to code paths and tests.
- `wiki/docs/*.md`: operator guides, command catalog, contributor and wiki maintenance rules, end-to-end tunnel tutorial.
- `scripts/check-wiki.mjs`: dependency-free validation for frontmatter, internal links, source paths, sidebar targets, and orphans.
- `package.json`: explicit `check:wiki` script only; do not update dependencies/lockfile.
- `docs/superpowers/specs/2026-11-26-project-wiki-design.md`: approved design.
- `docs/superpowers/plans/2026-11-26-project-wiki.md`: this execution plan.

## Tasks

### Task 1: Build wiki shell, provenance, and maintenance validation

**Files:**
- Create: `wiki/index.html`, `wiki/_sidebar.md`, `wiki/index.md`, `wiki/overview.md`, `wiki/pipeline.md`, `wiki/log.md`, `wiki/raw/SOURCE-SNAPSHOT.md`, `wiki/docs/wiki-maintenance.md`
- Create: `scripts/check-wiki.mjs`
- Modify: `package.json` (`scripts.check:wiki` only)

- [ ] Create Docsify shell with `/wiki/`-relative routing, search, sidebar, and a wikilink hook that skips `<pre>`/`<code>`.
- [ ] Add the required frontmatter, Russian page skeleton/content, source snapshot from committed HEAD `f517aa89003ca17b6e76c0021f5db00a7e975e7e`, and append-only initial log entry.
- [ ] Implement checker using Node built-ins. Exclude `wiki/log.md` and `wiki/raw/SOURCE-SNAPSHOT.md` from content frontmatter checks; validate all declared wikilink targets, `_sidebar.md` markdown links, source paths, and orphan pages (except index/overview/service files). Ignore fenced and inline code while scanning wikilinks.
- [ ] Add `"check:wiki": "node scripts/check-wiki.mjs"` without changing dependencies or test scripts.
- [ ] Run `node scripts/check-wiki.mjs`; confirm it fails on a temporary in-memory fixture or direct checker unit fixture for a broken link/frontmatter, without creating persistent bad wiki files; then run against current valid shell and confirm pass.

### Task 2: Write bot workflow and systems reference pages

**Files:**
- Create: `wiki/modules/topics-and-routing.md`, `sessions-and-opencode.md`, `servers-and-onboarding.md`, `server-monitor.md`, `stack-and-cli.md`, `tasks-and-orchestration.md`, `devops-and-quotas.md`
- Create: `wiki/docs/readme-and-commands.md`, `wiki/docs/contributing.md`

- [ ] Document user-visible behavior, boundaries, configuration names, source paths, and relevant tests for topics/scopes, OpenCode sessions/SSE, servers, monitoring, stack lifecycle, scheduled tasks/goals/orchestration, DevOps/quota.
- [ ] Cross-check every command against `src/bot/commands/definitions.ts` and actual registrations; note stale README/PRODUCT entries rather than repeating them as current.
- [ ] Document the current monitoring loopback classification exactly; do not claim the external loopback tunnel is monitored.
- [ ] Document contributor flow consistent with `AGENTS.md` and `GIT_WORKFLOW.md`; do not rewrite those files.

### Task 3: Write audio and reverse-tunnel end-to-end tutorials

**Files:**
- Create: `wiki/modules/audio-and-transcription.md`, `wiki/modules/audiobook.md`
- Create: `wiki/docs/local-opencode-reverse-tunnel.md`

- [ ] Document STT, transcription, downloader constraints, TTS, audiobook input formats and delivery from existing code/docs.
- [ ] Write the full local-machine → central host → bot tutorial: local OpenCode loopback/API/auth, SSH key and strict host-key validation, Windows Task Scheduler and Linux system-service alternatives, central restricted account/loopback listener, registry entry and secret name, bot selection/use, checks, outage/recovery, and revocation.
- [ ] Clearly distinguish local owner vs central administrator actions; state no bot-managed home SSH lifecycle, no macOS recipe, and no claim of production configuration.
- [ ] Mark current remote-monitor classification gap for the loopback-forward URL prominently.

### Task 4: Integrate navigation and audit the complete wiki

**Files:**
- Modify: `wiki/index.md`, `wiki/_sidebar.md`, `wiki/overview.md`, `wiki/pipeline.md`, `wiki/log.md`
- Modify: any wiki page requiring accuracy/link corrections

- [ ] Ensure each created page appears in both index and sidebar with an accurate one-line summary.
- [ ] Cross-link related pages without duplicating large content; every page except index/overview/service files has an incoming link.
- [ ] Append an ingest entry with all touched page paths; do not rewrite previous log entries.
- [ ] Run `npm run check:wiki` and validate Docsify routing/hook source manually or with focused Node checks.
- [ ] Verify frontmatter, Russian prose, current source paths, no secrets, no broken links/orphans, and no unstated production verification.
- [ ] Review `git diff --check`, exact status/diff scope, and preserve unrelated files.
- [ ] Commit only task-owned wiki/checker/package-script/spec/plan paths with a conventional `docs(wiki): ...` message; do not merge or push.

## Verification

Run from the worktree root:

```bash
npm run check:wiki
git diff --check
git status --short --branch
```

Expected: checker passes and reports all pages; whitespace check exits 0; status contains only wiki task files before commit. No TypeScript build/test run is needed because no application code or dependencies change.

## Self-review

- All design topics map to Tasks 1–4; the end-to-end bootstrap has its own tutorial task.
- The checker requirements are exact and use only built-ins; no pre-commit dependency or test-suite coupling.
- Monitoring limitation, unsupported tunnel mode, platform boundary, secret hygiene, and production verification caveat are explicit global constraints and task acceptance items.
- No release/production action is included.
