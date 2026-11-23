# SSH Reverse Tunnel for a Home OpenCode Server

**Status:** Approved feature design; implementation in progress under user authorization.

## Goal

Allow the central Telegram bot to use an OpenCode server running on a home computer that has no stable public IP, using SSH as the only connectivity mechanism and without opening inbound ports on the home router.

## Approved constraints and decisions

| Decision | Choice | Reason | Authorization | Evidence / status |
|---|---|---|---|---|
| Control plane | Existing bot remains on the central server | Preserve current deployment and Telegram polling model | User selected “bot-server — center” | Current product docs describe central bot and multi-server registry |
| Network path | Home computer initiates an SSH reverse port forward to central host | Handles changing home IP and NAT without a home inbound port | User selected outgoing tunnel; “только ssh” | SSH reverse forwarding is the intended design; runtime not tested |
| Lifecycle | Use standard OS service/task managers to start and recover the SSH client; do not require a separate `systemd --user` unit | User explicitly asked to remove this dependency and compare standard Windows/Linux mechanisms | User explicitly approved | Windows Task Scheduler/SCM and Linux system service/init variants researched; actual runtime remains untested |
| SSH authority | Dedicated tunnel-only account/key, no shell or arbitrary commands | Minimize impact of key compromise | User selected restricted key | Exact `sshd` restrictions require validation before implementation |
| Existing tunnel path | Keep current API URL/tunnel behavior; do not add another API transport or alter endpoint routing | User clarified tunnel/API connectivity already works | User explicitly corrected proposed additional transport | Existing client already makes API calls and health monitor probes remote servers |
| Bot monitoring | Extend existing server monitor to probe all servers it classifies as remote every 1 minute; first observed DOWN sends an alert, then reminders use 1, 2, 4, 8… minute intervals capped at 12 hours | Detect loss of the current tunnel/API path and provide escalating reminders without duplicate monitors | User explicitly approved | Current monitor checks hourly by default and only notifies transitions |
| Mute button | DOWN alert includes a button to mute reminders for that server's current outage; UP recovery alert is still sent and clears mute for the next outage | Silence ongoing reminders without hiding recovery or future incidents | User explicitly approved “до восстановления” | Persist mute with existing outage record so bot restart does not re-enable reminders |
| OS client supervision | Home Windows/Linux OS process/task manager starts and restarts SSH client; no mandatory systemd user unit; document OpenSSH client/server distinction and optional autossh | Dynamic IP/NAT requires home-initiated client | User requested standard Windows/Linux services and OpenSSH option | Documentation committed in 8905692; no target OS service configured |
| Scope | OS start/recovery guidance plus bot-side remote API health polling, exponential repeat alerts (12h cap), and per-incident mute callback | Implement requested reliability/notification behavior without remote command or service-control authority | User approved design in conversation | Local code/test work authorized; no production setup/restart/deploy authorized |

## Existing project context

- `PRODUCT.md` already describes multi-server registry support, scoped routing, server health/failover, and an unchecked “Future SSH tunnel mode configuration waitlist”.
- `src/server/types.ts` defines `TunnelServerManagementConfig` with `mode: "tunnel"`, `sshAlias`, `localPort`, `remoteHost`, and `remotePort`.
- `docs/MULTI_SERVER.md` explicitly states tunnel management is future/waitlist only and not supported in production.
- `src/server/client-provider.ts` creates the API client from `server.api.url`, supports an optional connect-failure `fallbackUrl`, and does not manage SSH tunnels.
- Existing SSH management is primarily server-initiated (`sshAlias`) and executes management commands; that is distinct from a home-initiated reverse tunnel.
- `docs/STACK_CONFIG.md` forbids putting private keys/passwords in server registry or service configuration.

## Approaches considered

1. **Manual reverse forward:** simplest operationally, but requires manual startup and recovery after network interruptions. Not recommended for this use case.
2. **Persistent SSH client managed by the native OS service/task manager (recommended):** the home-side `ssh` client maintains a reverse forward to a loopback-only central port. Windows Task Scheduler or a Windows service wrapper/SCM recovery, Linux system-level service manager (systemd system unit, OpenRC, or distro equivalent), or an already-installed supervisor may restart the client. The exact mechanism depends on OS and must not be conflated with OpenSSH itself.
3. **Bot-managed lifecycle and provisioning:** bot additionally provisions/restarts the home-side SSH service. This creates remote command and installation authority and is unnecessary for the first increment; defer unless separately approved.

## Proposed architecture

The home OpenCode server must listen only on the home computer’s loopback interface. A home-side SSH client connects outbound to a dedicated central SSH account and requests one fixed reverse forward. The listening end on the central host must bind only to `127.0.0.1` (never a wildcard/public address). The bot’s API URL for this server points to that local forwarded endpoint, so OpenCode HTTP/SSE traffic traverses the encrypted SSH channel without making the API publicly reachable.

The current API URL and client path remain unchanged; no new API transport field is introduced. The home OS service/task manager starts and restarts the home `ssh` client. `sshd` at home only accepts connections and cannot create the outbound reverse tunnel. Keepalives help detect some dead connections but do not reconnect; the OS manager restarts an exited client. The central bot monitors API reachability for all servers it currently classifies as remote once per minute. On a DOWN transition it sends an immediate alert and repeats after 1, 2, 4, 8… minutes, capped at 12 hours. A mute callback suppresses reminders for that server until recovery, while UP is always sent. Mute and next-reminder state are persisted with the existing outage record. Monitoring reports API reachability, not SSH process state, and grants no control over the home service. Existing `management.mode: "tunnel"` remains unsupported and unchanged.

## Security model and requirements

### Threats addressed

- Dynamic home IP, NAT, and ordinary inbound firewall rules: mitigated because the home machine initiates the SSH connection.
- Exposure of the OpenCode API to the public Internet: mitigated by loopback-only listening on both OpenCode at home and the reverse-forward endpoint on the central host.
- Compromise of the tunnel credential: limit account authority to the required forwarding destination and port; deny shell, PTY, agent/X11 forwarding, user RC, and arbitrary command execution where supported.
- SSH server impersonation: the home-side client must verify the central host key using pinned/managed `known_hosts`; no insecure “accept any host key” mode.
- Accidental broad bind or port collision: use one explicitly allocated fixed high port on central loopback, validate availability, and fail closed if the requested remote forward cannot be established.
- Unauthorized bot/API use: retain OpenCode API authentication where supported; tunnel access itself is not treated as user authentication. Telegram authorization remains enforced by the bot.

### Required controls to verify before implementation

1. Dedicated central SSH account with no interactive shell/command use and a dedicated key per home computer.
2. Restrict the key/account to remote forwarding only and to the exact loopback destination/port required. Validate `authorized_keys` restrictions and applicable `sshd_config` controls against the installed OpenSSH version; do not rely on one directive without checking interaction/precedence.
3. Disable TCP forwarding other than the one required remote forward; deny local, dynamic, agent, X11, TTY, and arbitrary command capabilities.
4. Ensure the SSH server does not enable `GatewayPorts` for this tunnel; confirm the resulting listening socket is exactly `127.0.0.1:<allocated-port>` with a runtime check.
5. Require strict host-key checking from the home computer. Document safe host-key provisioning/rotation.
6. Protect private key permissions and storage using the home OS’s standard SSH agent/key store where feasible. No private key, password, or key contents in `servers.json`, `.env`, logs, Telegram, or generated support bundles.
7. Handle key revocation/rotation and tunnel-user deprovisioning without affecting other SSH users.
8. Do not log secrets, authorization headers, prompts, or SSH private material. Log tunnel state and sanitized failure categories only.

## Availability and behavior

- Home OS task/service manager starts the SSH client at boot and restarts it when the process exits; document platform-specific limitations and do not promise detection of every half-open connection.
- The supervisor may be a stock OS service/task facility; a separate systemd user service is not mandatory. Document platform-native limitations and avoid presenting a single recovery guarantee as cross-platform behavior.
- Central bot checks all currently classified remote server APIs once per minute. DOWN alerts are immediate, with reminders after 1, 2, 4, 8… minutes, capped at 12 hours.
- Reminder mute is per server outage and persisted. Mute suppresses repeats only; recovery always sends UP and resets mute/backoff for the next incident.
- If tunnel setup fails (host-key mismatch, port collision, authentication/forwarding denial), fail closed and report a sanitized reason. Do not fall back to an unencrypted/public API endpoint.
- A successful SSH TCP connection alone is not proof OpenCode is healthy. The bot’s API health check remains authoritative for API availability; status should distinguish at minimum “tunnel unavailable” from “tunnel connected but OpenCode API unhealthy” where the existing status model permits it.
- When the home computer is off or asleep, the registered server is unavailable. Existing server availability/failover behavior must not silently reroute prompts to a different project/server unless the current explicit policy already authorizes that behavior.
- No automatic start/stop of the home OpenCode process is proposed in the first increment. The owner starts it locally; adding remote lifecycle control would require a separate least-privilege design.

## Configuration and integration boundaries

- `servers.json` and existing API URLs remain unchanged; no tunnel marker or transport field is added. SSH identity and lifecycle remain in OS/SSH configuration.
- SSH client identity, destination host key trust, and keepalive belong in standard SSH client configuration; process startup/recovery belongs in the native OS service/task manager (or a separately chosen OpenSSH adjunct such as `autossh` where explicitly available), not custom key handling in bot code.
- `TunnelServerManagementConfig` remains unsupported and is not required for monitoring; do not overload its fields with reverse-forward semantics.
- Ensure generated `/status` and `/servers` descriptions do not imply that the bot can administer the home host.
- Keep the remote OpenCode listener loopback-only and retain API authentication where available. Validate OpenCode’s supported bind/auth behavior for the installed version before choosing exact configuration.

## Alternatives and rejected scope

- VPN products/clients are excluded because the user specified SSH only.
- DDNS plus router port forwarding is excluded because it requires inbound exposure and does not meet the selected connection model.
- Public HTTPS relay or direct public OpenCode endpoint is excluded from this design.
- Bot-driven SSH commands, automatic installation, or remote OpenCode process management are deferred to avoid expanding credential authority.

## Testing and acceptance criteria for a future implementation

1. **Monitor unit:** remote servers are checked on a one-minute cadence; local and disabled servers are excluded; state/reminder transitions are deterministic with controlled time.
2. **SSH policy integration:** in an isolated test OpenSSH environment, the tunnel key can establish only the intended reverse forward; shell, command execution, TTY, agent forwarding, local/dynamic forwarding, alternate destination/port, and public bind attempts fail.
3. **Socket verification:** central listener is exactly loopback-bound; no public interface exposes the API. Verify with `ss -ltn` and an external-interface probe in a controlled environment.
4. **End-to-end:** existing API client remains unchanged; monitored API outage sends DOWN and recovery sends UP to the authorized primary notification chat.
5. **Reminder lifecycle:** verify immediate DOWN alert, 1/2/4… minute schedule capped at 12 hours, mute suppresses repeats until UP, UP is never muted, next incident alerts again, and state survives bot restart.
6. **OS recovery:** document/test platform-specific service/task restart after client exit and reboot; do not claim the manager detects every live-but-broken SSH connection.
7. **Security regression:** assert no key material appears in registry/settings/logs; callback authorization uses existing bot middleware; existing server-stage confirmation policies remain intact.
8. **Project quality:** run `npm run build`, `npm run lint`, and `npm test` in the implementation worktree; separately perform documented OpenSSH runtime checks. Unit tests/config presence alone do not establish production readiness.

Acceptance requires unchanged API/tunnel routing; one-minute checks for all current remote servers; persisted doubling reminders capped at 12 hours; an authorized per-incident mute button; an unconditionally sent recovery alert; OS-manager guidance for SSH-client startup/restart; and no added remote command authority.

## Decisions still open for implementation planning

These are routine implementation details unless inspection discovers a material security or operational conflict:

- Home OS support matrix and OS-specific service/task recipes (Windows Task Scheduler/SCM and Linux system-level managers; distinguish verified runtime from guidance-only support).
- Allocation/ownership of the central loopback port and tunnel account provisioning approach.
- Whether a separate tunnel-state field is needed; the approved scope uses existing API health and adds no SSH-process state reporting.
- OpenSSH server version and exact `sshd`/`authorized_keys` restrictions supported by the deployment host.
- Existing fallback behavior is unchanged by monitoring; tunnel configuration must continue to use its established safe endpoint.

## Authorization boundary

The user approved the plan and instructed implementation, including parallel exploration of Windows/Linux standard OS recovery mechanisms and OpenSSH options. Documentation and local code changes in the isolated feature worktree are authorized. Commit, merge/release, push, production provisioning, service restart, or deployment are not authorized.
