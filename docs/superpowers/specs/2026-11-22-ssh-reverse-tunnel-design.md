# SSH Reverse Tunnel for a Home OpenCode Server

**Status:** Implementation in progress per user approval; platform-service design updated after user clarification.

## Goal

Allow the central Telegram bot to use an OpenCode server running on a home computer that has no stable public IP, using SSH as the only connectivity mechanism and without opening inbound ports on the home router.

## Approved constraints and decisions

| Decision | Choice | Reason | Authorization | Evidence / status |
|---|---|---|---|---|
| Control plane | Existing bot remains on the central server | Preserve current deployment and Telegram polling model | User selected “bot-server — center” | Current product docs describe central bot and multi-server registry |
| Network path | Home computer initiates an SSH reverse port forward to central host | Handles changing home IP and NAT without a home inbound port | User selected outgoing tunnel; “только ssh” | SSH reverse forwarding is the intended design; runtime not tested |
| Lifecycle | Use standard OS service/task managers to start and recover the SSH client; do not require a separate `systemd --user` unit | User explicitly asked to remove this dependency and compare standard Windows/Linux mechanisms | User explicitly approved | Windows Task Scheduler/SCM and Linux system service/init variants researched; actual runtime remains untested |
| SSH authority | Dedicated tunnel-only account/key, no shell or arbitrary commands | Minimize impact of key compromise | User selected restricted key | Exact `sshd` restrictions require validation before implementation |
| Scope of this document | Cross-platform operational guidance for Windows/Linux standard service managers, with an OpenSSH-specific option; no bot-managed tunnel implementation in this increment | Avoid unnecessary user-service dependency while retaining secure recovery | User approved feature plan and instructed implementation | Documentation change in progress; no production setup or restart authorized |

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

The central bot continues to use the existing server registry and API client. The tunnel is provisioned and supervised outside Telegram by the home OS. A continuously running client process is necessary; `sshd` on the home machine only accepts connections and cannot create the outbound reverse tunnel. Native service managers can restart a terminated client, while keepalives help detect some dead connections; neither guarantees connectivity or detection of every half-open/faulted path. Existing `management.mode: "tunnel"` is only a type-level placeholder and must not be assumed to provide these transport semantics without further design and implementation.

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

- Home service starts at boot, keeps one tunnel session, detects a dead forwarding channel, and reconnects with bounded exponential backoff plus jitter; do not spawn duplicate tunnel processes.
- The supervisor may be a stock OS service/task facility; a separate systemd user service is not mandatory. Document platform-native limitations and avoid presenting a single recovery guarantee as cross-platform behavior.
- If tunnel setup fails (host-key mismatch, port collision, authentication/forwarding denial), fail closed and report a sanitized reason. Do not fall back to an unencrypted/public API endpoint.
- A successful SSH TCP connection alone is not proof OpenCode is healthy. The bot’s API health check remains authoritative for API availability; status should distinguish at minimum “tunnel unavailable” from “tunnel connected but OpenCode API unhealthy” where the existing status model permits it.
- When the home computer is off or asleep, the registered server is unavailable. Existing server availability/failover behavior must not silently reroute prompts to a different project/server unless the current explicit policy already authorizes that behavior.
- No automatic start/stop of the home OpenCode process is proposed in the first increment. The owner starts it locally; adding remote lifecycle control would require a separate least-privilege design.

## Configuration and integration boundaries

- `servers.json` remains the source of truth for server identity/API routing, but must contain no private key material. Any tunnel metadata should be declarative and non-secret (e.g. local forwarded API URL and optional expected tunnel state) only if integration needs it.
- SSH client identity, destination host key trust, and keepalive belong in standard SSH client configuration; process startup/recovery belongs in the native OS service/task manager (or a separately chosen OpenSSH adjunct such as `autossh` where explicitly available), not custom key handling in bot code.
- The currently typed `TunnelServerManagementConfig` fields describe a server-side SSH target and local/remote ports but do not express the home-initiated lifecycle clearly. Implementation must reconcile/replace that shape before marking `tunnel` supported; do not overload fields with ambiguous directionality.
- Ensure generated `/status` and `/servers` descriptions do not imply that the bot can administer the home host.
- Keep the remote OpenCode listener loopback-only and retain API authentication where available. Validate OpenCode’s supported bind/auth behavior for the installed version before choosing exact configuration.

## Alternatives and rejected scope

- VPN products/clients are excluded because the user specified SSH only.
- DDNS plus router port forwarding is excluded because it requires inbound exposure and does not meet the selected connection model.
- Public HTTPS relay or direct public OpenCode endpoint is excluded from this design.
- Bot-driven SSH commands, automatic installation, or remote OpenCode process management are deferred to avoid expanding credential authority.

## Testing and acceptance criteria for a future implementation

1. **Config/unit:** valid tunnel server configuration is parsed; invalid ports, missing endpoint, duplicate local ports, unsupported mode combinations, and unsafe wildcard bind settings are rejected.
2. **SSH policy integration:** in an isolated test OpenSSH environment, the tunnel key can establish only the intended reverse forward; shell, command execution, TTY, agent forwarding, local/dynamic forwarding, alternate destination/port, and public bind attempts fail.
3. **Socket verification:** central listener is exactly loopback-bound; no public interface exposes the API. Verify with `ss -ltn` and an external-interface probe in a controlled environment.
4. **End-to-end:** with home OpenCode bound to loopback, central bot API client can perform health, project/session listing, prompt/SSE flow; requests fail safely when tunnel or OpenCode is down.
5. **Recovery:** simulate network loss, server restart, bad key, host-key mismatch, remote port collision, and home sleep/offline. Confirm one client reconnects with bounded backoff and no duplicate remote forwards.
6. **Security regression:** assert no key material appears in registry/settings/logs; Telegram access whitelist and existing server-stage confirmation policies remain intact.
7. **Project quality:** run `npm run build`, `npm run lint`, and `npm test` in a dedicated implementation worktree; separately perform documented OpenSSH runtime checks. Unit tests/config presence alone do not establish production readiness.

Acceptance is not “SSH is connected”; it requires verified loopback binding, least-privilege forwarding, strict host-key checking, working OpenCode API/SSE through the tunnel, safe outage behavior, and documented key revocation.

## Decisions still open for implementation planning

These are routine implementation details unless inspection discovers a material security or operational conflict:

- Home OS support matrix and OS-specific service/task recipes (Windows Task Scheduler/SCM and Linux system-level managers; distinguish verified runtime from guidance-only support).
- Allocation/ownership of the central loopback port and tunnel account provisioning approach.
- Whether to add a dedicated tunnel-state health field to bot status or rely on API reachability plus sanitized logs in the first increment.
- OpenSSH server version and exact `sshd`/`authorized_keys` restrictions supported by the deployment host.
- Whether existing `fallbackUrl` remains disabled for tunnel-mode entries (recommended: no fallback to a public endpoint by default).

## Authorization boundary

The user approved the plan and instructed implementation, including parallel exploration of Windows/Linux standard OS recovery mechanisms and OpenSSH options. Documentation and local code changes in the isolated feature worktree are authorized. Commit, merge/release, push, production provisioning, service restart, or deployment are not authorized.
