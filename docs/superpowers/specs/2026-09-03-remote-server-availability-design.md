# Remote Server Availability Design

## Context

The bot maintains a persistent server registry in `servers.json`. A remote
server can remain registered while its SSH endpoint becomes unavailable. The
current lifecycle commands make a single SSH call, so an unreachable server
can repeatedly delay commands without a durable availability state.

The bot must support two separate operations:

- A deliberate administrator action that removes a remote server from the
  selectable server menu without deleting its configuration.
- Automatic handling of a registered remote server that becomes unreachable
  during ordinary stack-management operations.

## Goals

- Add `/server_del <alias>` to soft-disable a registered remote server by its
  `management.sshAlias`.
- Ensure a soft-disabled server no longer appears in `/servers` while keeping
  its `servers.json` entry and SSH alias intact.
- Limit SSH retries for registered remote stack-management commands to five
  attempts, with no unbounded SSH process or retry loop.
- Mark a remote server unavailable after all retry attempts fail and persist
  that transient state separately from registry configuration.
- Block later lifecycle commands directed to an unavailable server before any
  SSH command is started.
- Send a single notification to the invoking group's General topic when a
  server becomes unavailable.
- Re-check unavailable remote servers every four hours and automatically
  restore their availability after a successful SSH stack status command.
- Let `/server <alias>` offer recovery of an unavailable existing server by
  either restoring its saved configuration or running the onboarding flow again.

## Non-Goals

- Do not stop, restart, delete, or otherwise alter the remote host when
  `/server_del` is run.
- Do not delete the `servers.json` entry, its password environment variable,
  or the managed SSH alias.
- Do not apply SSH retry/backoff to OpenCode API calls, prompt routing, or
  local server management.
- Do not silently re-enable a server disabled through `/server_del`.
- Do not probe disabled servers in the four-hour availability sweep.

## Persistent State

`servers.json` remains the source of truth for configured servers. Its
`enabled` flag represents administrator intent:

- `enabled: false` means the server was intentionally soft-disabled and is
  excluded from `/servers`.
- `enabled: true` means the server is administratively selectable.

`settings.json` stores a new server-availability map keyed by server ID. Each
entry is created only after five failed SSH attempts and contains:

- `serverId`: the registered server ID.
- `unavailableSince`: ISO timestamp of the terminal failure.
- `lastError`: a bounded, secret-safe SSH failure message.
- `notificationTargets`: deduplicated Telegram delivery targets already
  notified about the outage. A group target is its General topic
  (`threadId: null`); a direct-message target also has `threadId: null`.

The absence of an entry means the enabled server is available. Availability
state is not written for local or non-SSH servers. Existing settings files
must load with an empty availability map.

## Soft Disable Command

`/server_del <alias>` is a control-plane command.

1. Parse and trim the required alias.
2. Load the registry and find exactly one remote server whose
   `management.mode` is `stack` and whose `management.sshAlias` equals the
   argument.
3. Reject an unknown alias, a local server, or an already disabled server with
   a localized explanation.
4. Rewrite `servers.json`, preserving ordering and `defaultServerId`, with
   only that server's `enabled` flag changed to `false`.
5. Clear its transient unavailable state, because the server is no longer a
   candidate for health recovery.
6. Reply with the server name and alias. The command performs no SSH call.

Disabled servers remain in `servers.json` for later manual editing or a
future re-enable action. `/servers` continues to render only enabled servers,
so a soft-disabled server does not appear in its inline menu.

## SSH Availability Guard

All registered remote stack-management calls pass through one availability
guard before executing their requested operation:

- `/status` for remote stack status.
- `/start_oc`, `/stop_oc`, and `/restart_oc`.
- `/service start|stop|restart <name>`.

The guard applies only when `management.mode === "stack"` and
`management.sshAlias` is present. Local stack commands and unsupported
management modes retain their existing behavior.

### Retry Policy

For an eligible server that has no unavailable entry:

1. Execute the requested SSH stack command with a bounded `execFile` timeout.
2. If it fails, retry the same command at most four more times.
3. Wait before retries for 1, 2, 4, and 8 minutes respectively.
4. A successful attempt returns the command result and does not write
   availability state.
5. After the fifth failure, persist the unavailable entry and return a typed
   unavailable result instead of executing further work.

Concurrent commands for the same server share one in-flight retry sequence.
They must not start parallel retry loops or emit duplicate terminal
notifications. Callers joining an existing sequence receive the same final
result.

When an unavailable entry already exists, the guard immediately returns the
typed unavailable result without invoking SSH or waiting.

## General Topic Notifications

The availability guard receives the command origin. On a terminal failure it
resolves the General topic for that group and sends one localized notification
there containing the server name, SSH alias, and recovery guidance. If the
origin is already General, it sends there. A direct-message invocation gets a
direct reply because it has no General topic.

The notification is an operational event and is logged at `warn`; failures to
deliver the Telegram notification are logged but do not re-run SSH work.

## Automatic Recovery

Bot startup creates one availability-monitor interval with a four-hour period.
Each run:

1. Loads the registry and the availability map.
2. Selects only servers that are both enabled and marked unavailable and have
   an SSH-managed stack configuration.
3. Runs one bounded remote `status --json` command per selected server, with
   no five-attempt retry policy.
4. On success, removes the server's unavailable state and sends one localized
   restoration notification to each persisted notification target that
   previously received an outage notification for that server.
5. On failure, leaves its state unchanged and logs the probe result at debug.

The interval is owned by bot lifecycle initialization and must be cleared when
the bot stops or test setup resets the bot lifecycle. No duplicate interval is
created when the bot is initialized more than once in a process.

## Manual Recovery Through `/server`

When `/server <alias>` matches an existing remote registry entry that has an
unavailable state, it does not immediately begin restore selection. Instead it
shows an inline recovery menu with two actions:

- **Enable saved configuration** removes the unavailable entry, preserves the
  existing `servers.json` entry, and confirms that normal lifecycle commands
  are allowed again. It does not send SSH or alter `enabled`.
- **Run onboarding again** continues the existing onboarding flow for that
  alias with `allowUpdate: true`, so a successful onboarding run replaces the
  matching registry entry. The existing restore selection and remote-bot-mode
  choices still apply.

The menu is scoped through `interactionManager`, uses an explicit recovery
stage, and ignores stale callbacks. If the alias is not an unavailable
registered server, `/server` retains its existing onboarding behavior.

## Error Handling

- SSH subprocesses must use a finite timeout. Timeout and connection failures
  count as failed attempts.
- The last stored error must not contain credentials, key contents, or command
  environment.
- Registry write failures for `/server_del` do not change availability state
  and are reported to the caller.
- A failed availability probe must not clear a persisted unavailable entry.
- A disabled server is never automatically restored to enabled state.

## Test Scenarios

### Soft Disable

- Given an enabled remote stack server with alias `her`, when `/server_del her`
  runs, then its persisted registry entry has `enabled: false` and no SSH call
  is made.
- Given a soft-disabled server, when `/servers` renders, then its selection
  callback is absent.
- Given an unknown, local, or already disabled alias, when `/server_del` runs,
  then the registry is unchanged and the caller receives the localized error.

### Availability Guard

- Given an available remote server, when its first SSH lifecycle command
  succeeds, then it runs once, returns success, and has no unavailable state.
- Given an SSH command that fails five times, when the guard runs, then it
  invokes delays of 1, 2, 4, and 8 minutes, persists unavailable state after
  the fifth result, and performs no sixth SSH attempt.
- Given a server already marked unavailable, when any covered lifecycle command
  runs, then the command is rejected without SSH execution or delay.
- Given two concurrent commands for the same failing server, when both enter
  the guard, then they share five attempts and cause one terminal notification.
- Given a local stack server, when lifecycle commands run, then no availability
  retry policy or unavailable state is used.

### Notification And Recovery

- Given terminal SSH failure from a forum topic, when the guard marks the
  server unavailable, then exactly one notification is sent to the same
  group's General topic.
- Given terminal SSH failure from General, when the guard marks the server
  unavailable, then the notification is sent in General without a thread ID.
- Given an unavailable enabled remote server and a successful four-hour probe,
  when the monitor runs, then its unavailable state is removed and a recovery
  notification is sent to remembered General topics.
- Given a failed four-hour probe, when the monitor runs, then unavailable state
  remains unchanged and no recovery notification is emitted.
- Given `/server her` for an unavailable registered alias, when the user picks
  saved configuration, then unavailable state clears without SSH or registry
  mutation.
- Given the same recovery menu, when the user picks re-onboarding, then the
  established onboarding flow is used with registry update enabled.

## Documentation

Update the Russian multi-server guide, English multi-server guide, command
definitions, and product command list to document `/server_del`, the
unavailable status, automatic four-hour recovery, and `/server` recovery
choices.
