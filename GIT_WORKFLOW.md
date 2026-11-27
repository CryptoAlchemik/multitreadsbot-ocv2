# Git Workflow

These rules govern Git changes in this repository. More specific release,
versioning, and parallel-work instructions in `AGENTS.md` remain in force.

## Isolate work

- Start from a dedicated feature branch and worktree; do not develop directly
  on `main`.
- Before starting, inspect `git status` and `git worktree list`. Treat existing
  changes and worktrees as other people's work unless their ownership is clear.

## Preserve other work

- Do not delete, move, overwrite, or stage user or other-session uncommitted
  files. Stage only paths that belong to the task.
- Do not use `git reset`, `git clean`, `git stash`, or force-push to bypass a
  blocker or make the working tree appear clean.

## Tests

- Before a focused local Vitest run, verify the shell's actual cgroup from
  `/proc/self/cgroup` and the mounted cgroup-v2 path. Fail closed without running
  tests if it is inside `/system.slice/opencode-v2.service` or its descendants;
  restarting that service also kills the bot. Run only from a separate system
  manager transient scope whose effective `memory.max` is `3221225472` and
  `memory.swap.max` is `0`; verify both values at the shell's resolved cgroup
  path immediately before starting tests. If either check is unavailable or
  differs, do not run locally. The focused command is
  `npm test -- --pool=forks --maxWorkers=1 --no-file-parallelism --no-coverage`.
- Hosted CI runs the full Vitest suite with two fork workers and a 2048 MiB Node heap; it does not replace or filter tests.
- Shell tests under `tests/*.test.sh` are standalone scripts, not part of the npm/Vitest test command. Run a relevant script explicitly when changing its behavior; do not add service-management scripts to bot CI because they exercise unrelated host operations.
- Keep `package.json` and `package-lock.json` coordinated in a dependency-change task. This CI task does not authorize either manifest to change. `npm ci` plus the workflow's manifest diff check ensures dependency installation does not rewrite either file.
- A dependency or lockfile change outside the task's explicitly intended
  manifest changes is independent work and requires separate user approval
  before editing. Do not bundle or infer approval for it. Ordinary release
  helper version bumps that intentionally update `package.json` and
  `package-lock.json` together are part of that authorized release operation,
  not independent lockfile work.

### Workflow trigger topology caveat

The current concurrency group is keyed by workflow and ref, and
`cancel-in-progress: true` cancels older runs only when another run has that
same group. A `push` run and a `pull_request` run can therefore both execute
for the same change when their refs differ; this setting is not cross-trigger
deduplication. For a future workflow change, prefer `pull_request` plus pushes
to `main` and dedicated CI-candidate branches that do not have PRs, so one
change is not needlessly validated by both triggers. Do not change triggers as
part of this documentation update.

## Preflight Git writes

Before committing or integrating, verify the current branch, `HEAD`, working
tree status, exact diff scope, and the checks agreed for the change. If the
state has changed or is ambiguous, stop and report it before writing.

## Commit only the agreed scope

- Run tests, lint, build, TypeScript checks, and an independent review when
  they are part of the agreed acceptance criteria.
- Include only task-related files and use a Conventional Commit message.
- Once the task's change set is complete and verified, commit it on the task's
  own feature branch without asking for a separate GO. Do not commit incomplete
  or unverified work, or work the user explicitly said to leave uncommitted.
- This standing task-scoped commit rule does not authorize integration to
  `main`, release/tagging, pushing, deployment, or restarting. Follow the
  release helper's integration prompt/approval flow when applicable; seek any
  required authorization for those separate operations.
- Keep the backoff feature uncommitted until it is separately decided.

## Integration requires separate authorization

A feature commit does not authorize merging or fast-forwarding `main`, pushing,
releasing, or deploying. Obtain explicit authorization for the exact target
and scope of each operation.

Integrate only the approved commit. Before integration, verify that `main` is
at the expected `HEAD`, the target commit is the expected one with no unrelated
commits, and untracked file names do not collide. Use fast-forward-only
integration; stop if any condition differs.

For release-helper validation targeting a particular hosted-green feature commit,
recommend that exact published candidate SHA and branch to the release operator.
Require a fresh hosted check after any rebase or release-generated commit; never
substitute a `--skip-checks` option for that result.

## Release and service changes are separate

Commit or merge authorization does not authorize a release, build, or service
restart. Before release or service work, verify the target, disk space,
rollback path, and service. Restart only the explicitly named service through
the stack script documented in `AGENTS.md`.

## Do not repeat unchanged approvals

When the user has authorized an exact commit, fast-forward, or deployment, and
the target, commit set, branch state, and impact have not changed, proceed
without asking for the same approval again. Ask again only when one of those
conditions changes.
