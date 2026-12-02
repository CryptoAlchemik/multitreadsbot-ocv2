# Project Wiki Design

## Goal

Create a Russian-language, navigable project wiki modeled on the useful conventions of the neighboring `mcp-tg/wiki`, documenting the bot's existing behavior in enough detail for users and maintainers, and providing an end-to-end operational guide for connecting a local OpenCode machine to the bot through an SSH reverse tunnel.

## Audience and outcomes

- **Bot operators** can understand the Telegram workflows, configure servers, and diagnose common operational states.
- **Local-machine owners** can follow the complete path from a local OpenCode API through OS-managed SSH client startup to server registration and use in the bot.
- **Contributors** can locate implementation sources and follow repeatable wiki and code-documentation rules.

## Scope and boundaries

- Wiki pages are written in Russian; code identifiers, paths, command names, and environment variable names retain their original spelling.
- The wiki documents features present in the inspected source snapshot. Claims must cite repository paths and distinguish implemented, documented-only, planned, and unverified behavior.
- The reverse-tunnel guide covers the whole path: local OpenCode bind/API and credentials; SSH client/key/host verification; OS startup/recovery on Windows and Linux; central `sshd` account/forward/listener; server registry and secret provisioning; bot selection/use; monitoring and recovery.
- Separate local-machine and central-host administrator responsibilities. Do not imply the bot installs or supervises the home SSH client.
- Do not change the API route or add a tunnel flag. Reverse tunnel registration continues to use the existing `api.url` and `management.mode: "external"`; `management.mode: "tunnel"` remains unsupported for this workflow.
- Preserve security guidance: loopback-only endpoints, dedicated restricted SSH identity, host key verification, no secrets in registry/wiki/logs, and no unsafe public fallback.
- Windows and Linux instructions are in scope. macOS is not currently covered by the approved source guide; state this limitation rather than inventing an unverified recipe.
- No code feature changes, dependency additions, production setup, service changes, publication, push, or merge are part of this wiki task.

## Structure

Use a `wiki/` subtree and Docsify, following the neighboring wiki's navigation and maintenance style without importing `mcp-tg`-specific facts or its wiki repository rules wholesale.

### Navigation and provenance

- `wiki/index.html`: Docsify app, search, sidebar, and a `markdown`/`afterEach` hook that renders `[[category/page]]` and `[[category/page|label]]` wikilinks while leaving code/preformatted blocks untouched.
- `wiki/_sidebar.md`: grouped links to all reader-facing pages.
- `wiki/index.md`: catalog of all wiki pages, each with a short scope summary.
- `wiki/overview.md`: system boundaries, feature map, audience entry points, and source snapshot caveat.
- `wiki/pipeline.md`: Telegram → bot scope/handler → OpenCode V2 API/SSE → summary/output, plus the local reverse tunnel transport path.
- `wiki/log.md`: append-only wiki change log.
- `wiki/raw/SOURCE-SNAPSHOT.md`: committed source SHA/date and explicit note that local dirty files were not used as authoritative behavior.

### Functional reference pages

- `wiki/modules/topics-and-routing.md`: General/session/service topic roles, scope isolation, interaction guards, message routing, pinned status, concurrency/rate limits.
- `wiki/modules/sessions-and-opencode.md`: projects, sessions, prompt/abort, OpenCode V2 client and SSE, streaming, questions/permissions, models/agents/variants, history and worktrees.
- `wiki/modules/servers-and-onboarding.md`: server registry, scopes, management modes, onboarding, policies/confirmation, remote sessions, secret names and fallback behavior.
- `wiki/modules/server-monitor.md`: eligibility/classification, health checks, down/up notifications, persisted reminder/backoff/mute semantics, and known reverse-tunnel loopback classification limitation.
- `wiki/modules/stack-and-cli.md`: runtime modes, CLI bootstrap, configuration paths, service lifecycle boundaries and stack status.
- `wiki/modules/tasks-and-orchestration.md`: scheduled tasks, per-session goals, subagents/orchestration, global orchestrator and its autonomy boundary.
- `wiki/modules/devops-and-quotas.md`: DevOps topic/commands/watchdog, quota reporting, model research, and manual PTY/quota triage.
- `wiki/modules/audio-and-transcription.md`: voice/audio inputs, STT providers/model selection, transcription topics, MCP downloader constraints, TTS settings/providers/retries.
- `wiki/modules/audiobook.md`: `/whisper_book` supported formats, parsing, chapter/chunk synthesis, key/cooldown behavior, merge and Telegram delivery.
- `wiki/docs/readme-and-commands.md`: operator quick start and command catalog checked against `src/bot/commands/definitions.ts` plus separately registered commands, explicitly flagging README/PRODUCT drift.
- `wiki/docs/contributing.md`: branch/worktree rules, testing/build/lint, documentation update obligations, commit/release boundaries as currently instructed by the repository.
- `wiki/docs/wiki-maintenance.md`: page schema, link syntax, source attribution, index/sidebar/log updates, stale-claim handling, no-secret rule, validation command, optional local Git hook setup.
- `wiki/docs/local-opencode-reverse-tunnel.md`: complete local-to-bot tutorial described above, including prerequisites, Windows Task Scheduler and Linux system manager alternatives, central setup, registry integration, validation, failure/recovery, teardown, and an explicit support/unverified matrix.

No decision records are invented. If no decisions index is needed by the initial content, omit it; otherwise include only confirmed decisions with evidence and link it from the index.

## Validation and hooks

- Add a dependency-free Node.js script `scripts/check-wiki.mjs` and an explicit `npm run check:wiki` entry. It checks required frontmatter fields and dates (excluding the service log and provenance file), local wikilink targets, Docsify sidebar markdown targets, and orphan pages except the designated index/overview/service files. It must ignore links inside fenced/inline code and validate source paths when a page declares one.
- This check is manually runnable and does not join `npm test` unless separately requested.
- Do not add executable Git hook files, a pre-commit framework, dependencies, or automatic hook installation. The maintenance page may document an optional user-local hook that calls `npm run check:wiki`; installation must not overwrite existing hooks.
- Validate Docsify link behavior by focused script/fixture checks or a local static inspection; no external publication is included.

## Accuracy requirements

- Use the current committed code and docs as the source of truth, then check each feature page against the relevant tests. Record exact source paths and key user-visible states, not callback internals.
- The existing `PRODUCT.md` contains stale command names and unfinished checkboxes. Do not silently repeat stale status; identify and verify mismatches. Avoid editing `PRODUCT.md` unless a verified documentation correction is necessary and remains within scope.
- The monitor's current `isRemoteServer()` returns true for stack-managed servers with `sshAlias`, or APIs whose hostname is neither `localhost` nor `127.0.0.1`. Therefore a reverse-tunnel API at `http://127.0.0.1:<central-port>` with `management.mode: "external"` is not currently eligible for its remote monitoring. State this clearly; do not promise the published monitor feature covers this topology without a separately authorized code change.
- The guide's central `sshd` restrictions and OS service/task recipes are operational instructions, not proof that a particular host is configured or tested. Keep those qualifications adjacent to commands/examples.

## Acceptance checks

1. All pages listed in the index/sidebar exist and all internal wikilinks resolve.
2. Every wiki content page has valid required YAML frontmatter and Russian prose.
3. The local Node wiki check passes and reports the number of checked pages.
4. The tunnel article describes both local and central ownership through successful bot use; it does not misstate monitoring eligibility, tunnel management support, OS automation, or deployment state.
5. The source snapshot records the exact committed base and all audited pages point to committed paths.
6. Existing user edits outside the isolated worktree remain untouched. The wiki feature branch is committed only after the documentation and checks are complete; no merge, push, release, deployment, or publication occurs.

## Self-review

- Scope is one documentation deliverable; pages are grouped by user-facing domains to avoid one giant feature dump.
- Validation uses Node built-ins and existing npm scripts only; no new dependency or automatic hook side effect is introduced.
- The loopback-monitoring limitation is an explicit incompatibility between the current monitor classifier and this reverse-forward topology, not an assumption to paper over.
- Platform support is bounded to the existing Windows/Linux guidance; macOS remains explicitly undocumented/unverified.
