# Home OpenCode over an SSH reverse tunnel

This guide connects a home OpenCode server behind NAT or a changing public IP to the existing central Telegram bot. The home computer initiates the SSH connection, so no inbound port is opened on the home router. The bot uses the existing server API client; it does not install software, run commands, or start/stop OpenCode on the home computer.

The central bot monitors API health for every enabled server it classifies as remote once per minute. It sends a DOWN alert when an outage is detected, then reminder alerts after 1, 2, 4, 8… minutes, capped at 12 hours. The DOWN message has a button to mute repeats for that outage; a recovery alert is always sent and the next outage alerts normally. Monitoring proves OpenCode API reachability, not SSH process state.

## What runs where

- **Home:** a continuously running SSH **client** (`ssh`) requests one reverse TCP forward to the central host. A standard OS task/service manager starts it at boot and restarts it when its process exits.
- **Central host:** an SSH **server** (`sshd`) accepts that client and permits only the designated reverse forward. The forwarded listener and the bot's API URL use `127.0.0.1`.
- **OpenCode:** listens only on home loopback, for example `127.0.0.1:4096`.

SSH is the protocol; OpenSSH is a common implementation. `sshd` is the server and only accepts connections. It cannot initiate the home's outbound connection. OpenSSH `ssh` is the client that creates `-R`; `ssh-agent` only provides keys and does not start/reconnect a tunnel. **Without a running SSH client process there is no tunnel.**

## Security prerequisites

The central administrator must provision a dedicated account and key per home computer, restricted to remote forwarding to one assigned `127.0.0.1:<central-port>` only. Deny shell, command execution, TTY, agent/X11, local and dynamic forwarding. Verify the effective policy for the installed SSH server version and confirm the actual listener with `ss -ltn`; client settings alone do not enforce this boundary.

Use a verified central host key and strict host-key checking. Keep OpenCode and the central forwarded port loopback-only. Keep credentials out of `servers.json`, logs, and Telegram. Do not configure a public API fallback. Do not use a normal administrator's SSH account/key.

OpenSSH server controls such as `AllowTcpForwarding remote`, `PermitListen`, `GatewayPorts no`, and authorized-key options such as `restrict` and `port-forwarding` have version-specific interactions. The central administrator must consult the installed version's documentation and test both permitted and denied operations with the dedicated key. A blanket restriction may also block the required tunnel; do not paste an unverified generic `sshd_config` fragment into production.

## SSH client configuration

Configure the SSH client on the home computer. The following options are supported by OpenSSH clients; exact file paths differ by OS. Replace the sample host, user, and ports with administrator-assigned values. Each home computer needs its own central port.

```sshconfig
Host home-opencode-tunnel
    HostName central.example.net
    Port 22
    User opencode-tunnel-home1
    IdentityFile ~/.ssh/home-opencode-tunnel
    IdentitiesOnly yes
    BatchMode yes
    StrictHostKeyChecking yes
    UserKnownHostsFile ~/.ssh/known_hosts
    ExitOnForwardFailure yes
    ServerAliveInterval 30
    ServerAliveCountMax 3
    RequestTTY no
    RemoteForward 127.0.0.1:4417 127.0.0.1:4096
```

The `RemoteForward` listener is on the central host at `127.0.0.1:4417`; traffic travels through SSH back to home `127.0.0.1:4096`. Never change the listen address to a wildcard, `0.0.0.0`, or a public interface. Verify the central host key fingerprint via a trusted channel before adding it to `known_hosts`; do not accept an unverified first connection.

`ServerAliveInterval` / `ServerAliveCountMax` help detect some unresponsive SSH connections and cause the client to exit after missed replies. They do **not** reconnect it. `ExitOnForwardFailure` fails the initial connection if the requested forward cannot be established; it does not continuously health-check OpenCode or every forwarded connection. Recovery requires the OS process manager to start `ssh` again or an explicitly chosen SSH monitor.

## Windows: Task Scheduler or a Windows service

### Native baseline: Task Scheduler

Windows OpenSSH Client provides `ssh.exe`; it is a client process, not a Windows service. A practical built-in baseline is a Scheduled Task configured to:

1. Trigger **At startup** (not only At log on) if the tunnel must be available before interactive sign-in.
2. Run under a dedicated Windows account that can read the SSH config, private key, and `known_hosts`; choose whether the task runs while the user is logged off according to the machine's policy.
3. Launch the installed `ssh.exe` with `-N home-opencode-tunnel` (the `RemoteForward` is in the SSH config above).
4. Disable interactive prompts and verify the task's working directory, environment, permissions, and log output.
5. Configure Task Scheduler's restart-on-failure behavior where available and test that a cleanly exited client is launched again.

Task Scheduler is a boot/failed-task launcher, not an SSH tunnel health monitor. A scheduled task can retry after `ssh.exe` exits, but does not guarantee detection of every half-open connection or a process that remains alive while forwarding is unusable. A task running as `SYSTEM` has a different profile, home directory, SSH config, keys, and `known_hosts`; do not assume the interactive user's SSH files are visible to it. Avoid a passphrase prompt that cannot be answered in the background. The Windows `ssh-agent` can provide keys but does not supervise `ssh.exe`.

### Windows Service Control Manager

SCM recovery actions apply to a Windows **service**, while `ssh.exe` is not itself a service. To use SCM restart policies, a service wrapper (or a purpose-built service) must own and monitor the child `ssh.exe`; this adds a component to install and maintain. SCM can restart a failed wrapper, but does not prove the SSH forwarding path is healthy if the wrapper stays alive while its child is stuck. Configure and test child monitoring, restart limits/backoff, service account access to key material, and logs. Do not describe SCM recovery as a built-in property of OpenSSH.

## Linux: native system service managers

Prefer the host's existing **system-level** service manager when the tunnel must start at boot independently of interactive login. This does not require a separate `systemd --user` manager/unit.

On a Linux distribution using systemd, an administrator can install a system unit similar to the following, using a dedicated OS account and a verified SSH config/key location:

```ini
[Unit]
Description=Home OpenCode SSH reverse tunnel
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=opencode-tunnel
ExecStart=/usr/bin/ssh -N home-opencode-tunnel
Restart=on-failure
RestartSec=10
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
```

This is a **system service**, not a user service. The administrator must ensure the selected account can read its SSH config, private key, and `known_hosts`, cannot modify protected files, and does not need an interactive passphrase prompt. Validate hardening directives against the local systemd version and paths before enabling. `network-online.target` is only an ordering hint; it does not guarantee DNS, Internet access, or central-host reachability.

For distributions using OpenRC or another init system, use the platform's native system service/supervisor and configure its supported respawn policy. Do not assume identical syntax or restart semantics across distributions. A cron `@reboot` entry can start a process but is not, by itself, a supervisor; a NetworkManager dispatcher is a network-event hook, not a substitute for process monitoring. Avoid adding a new third-party supervisor solely for one tunnel if the OS already provides a suitable service manager.

## Optional OpenSSH reconnection helper

`autossh` is an optional external monitor that can restart OpenSSH after some connection failures. It is not part of the OpenSSH client/server itself, is not universally installed, and still needs a native OS service/task manager to launch it at boot and recover if the monitor exits. Keep the same loopback bind, host-key checks, and central least-privilege policy. Test the selected `autossh` version and failure scenarios; do not assume it detects every case or guarantees end-to-end API availability.

## Register the server in the central bot

Use the central loopback port from the SSH configuration and the existing external-management mode:

```json
{
  "id": "home-workstation",
  "name": "Home workstation",
  "enabled": true,
  "api": {
    "url": "http://127.0.0.1:4417",
    "username": "opencode",
    "passwordEnv": "HOME_OPENCODE_PASSWORD"
  },
  "management": { "mode": "external" }
}
```

Supply `HOME_OPENCODE_PASSWORD` through the bot host's established secret mechanism. Never put passwords or private keys in `servers.json`. Do not configure `fallbackUrl`: if the tunnel fails, requests must fail closed rather than silently using a public endpoint. `management.mode: "external"` is intentional; the bot does not administer the home host. The existing `management.mode: "tunnel"` is not production-supported for this reverse-tunnel direction.

## Verify and recover

1. Start the scheduled task/system service and check its status and sanitized logs.
2. On the central host, verify `ss -ltn` shows exactly `127.0.0.1:4417`, not `0.0.0.0`, `[::]`, or a public address.
3. From the bot host, verify authenticated OpenCode API health and project/session listing through `http://127.0.0.1:4417`.
4. From an external host, verify the central public interfaces do not accept connections on the forwarded port.
5. Stop the client and confirm the bot reports the server unavailable without silently routing prompts elsewhere. Restart the client and verify API recovery.
6. Test home reboot, logout, loss and restoration of network, central SSH restart, wrong host key, denied key, and central-port collision. Confirm there is no duplicate tunnel process and that the manager retries within its configured policy.
7. To revoke access, stop/disable the home task/service, remove the machine's public key from the dedicated central account, and disable/remove the corresponding registry entry and secret after checking active sessions. Rotate keys independently per machine.

The examples are operational guidance, not a claim of production setup. OS service managers can restart an exited client; keepalives can detect some dead connections. None can guarantee availability while the home computer, network, central server, DNS, or OpenCode is unavailable, or detect every failure where a process remains alive. Verify actual tunnel and API behavior on the target platform.
