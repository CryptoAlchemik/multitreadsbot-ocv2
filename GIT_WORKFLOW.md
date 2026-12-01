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

## Wiki and documentation changes

- Wiki/documentation changes for this project are made on `main` and committed
  immediately (no feature branch), with only the wiki paths staged.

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
