# SSH Reverse Tunnel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Support a home OpenCode instance behind NAT by documenting a least-privilege, home-initiated SSH reverse tunnel to a loopback-only endpoint on the existing central bot host.

**Architecture:** Use the OS's existing process/task manager to start and restart the stock SSH client on the home computer; guidance covers Windows Task Scheduler/SCM wrapper and Linux system-level service managers, while explaining an optional OpenSSH `autossh` helper separately. Do not require a separate `systemd --user` unit or add bot-side tunnel supervision. The home client requests one `ssh -N -R 127.0.0.1:<central-port>:127.0.0.1:<home-port>` connection; the existing bot registry calls that API URL with `management.mode: "external"`. Central SSH account/key restrictions are operator-provisioned prerequisites; platform recovery is guidance only until runtime-tested on those OSes.

**Tech Stack:** Existing TypeScript/Node.js bot and `servers.json`; OpenSSH client/server; Windows Task Scheduler or service wrapper/SCM; Linux system-level service managers; optional `autossh`; existing `@opencode/client` API/SSE client.

## Global Constraints

- SSH is the only transport; the home computer initiates the connection and no inbound home-router port is opened.
- The bot remains on the central host; no remote command execution or OpenCode start/stop from Telegram is added.
- Home OpenCode and the reverse-forward listener bind only to loopback; no wildcard bind or public API fallback is enabled.
- Use a dedicated tunnel-only SSH account and key, with no shell or arbitrary command execution; verify restrictions against the actual OpenSSH version before production use.
- Strict host-key verification is required; no insecure host-key acceptance mode.
- Never store private key material, passwords, authorization headers, or secrets in `servers.json`, `.env`, logs, or Telegram.
- Keep the `tunnel` management mode explicitly unsupported until reverse-forward directionality is modeled and validated; use existing `external` management mode in the first increment.
- No commit, merge/release, push, production provisioning, service restart, or deployment is authorized by this plan.

---

## File map

- Modify `docs/MULTI_SERVER.md`: add an English setup procedure, configuration example, explicit tunnel-mode limitation, and security checklist.
- Modify `docs/MULTI_SERVER_RU.md`: add matching Russian instructions and preserve consistent security constraints.
- Modify `PRODUCT.md`: replace the generic waitlist line with the delivered documented SSH reverse-tunnel setup, while keeping unimplemented automation clearly unchecked/out of scope.
- Create `docs/ssh-reverse-tunnel/README.md`: cross-platform Windows/Linux service and task manager options, OpenSSH client/server distinction and optional autossh, SSH client config, installation/verification/rotation/removal instructions, and example `servers.json` entry.
- Modify `tests/server/registry.test.ts` only if registry behavior is changed; current plan expects no production TypeScript changes and uses the existing registry behavior.

## Task 1: Verify tunnel config uses existing supported registry behavior

**Files:**
- Test: `tests/server/registry.test.ts`
- Read-only references: `src/server/registry.ts`, `src/server/client-provider.ts`, `src/server/management.ts`

**Interfaces:**
- Consumes: current `ServerConfig` and `loadServerRegistry({ filePath })` behavior.
- Produces: documented config entry with `api.url` pointing to `http://127.0.0.1:<central-loopback-port>` and `management: { mode: "external" }`.

- [x] **Step 1: Verify shared dependency ownership before test setup.**

Run from the canonical checkout:

```bash
node -p "require('./package.json').packageManager ?? 'npm (package-lock.json present)'"
test -f package-lock.json && test -f /var/opt/multitreadsbot-ocv2-worktrees/ssh-reverse-tunnel/package-lock.json
readlink -f node_modules
readlink -f /var/opt/multitreadsbot-ocv2-worktrees/ssh-reverse-tunnel/node_modules || true
```

Expected: npm is the project package manager; manifests and lockfiles match; canonical checkout has `node_modules`; worktree dependency policy is explicit before creating a symlink. Do not install or mutate packages.

- [x] **Step 2: Run the focused current registry test.**

Run from the implementation worktree after safely linking the existing canonical dependency tree:

```bash
/var/opt/multitreadsbot-ocv2/node_modules/.bin/vitest run tests/server/registry.test.ts
```

Expected: existing registry tests pass. The test-only check is evidence the already-supported `external` config loads; it does not test a live SSH tunnel.

- [x] **Step 3: Confirm no bot code change is required.**

Inspect `src/server/registry.ts`, `src/server/client-provider.ts`, and `src/server/management.ts` and verify: registry accepts external management, API client uses `api.url`, and no bot-managed tunnel lifecycle is implied. If this fails, stop and revise the spec/plan before writing TypeScript.

## Task 2: Add cross-platform OS-managed recovery guide

**Files:**
- Create: `docs/ssh-reverse-tunnel/README.md`
- Modify: `docs/MULTI_SERVER.md`

**Interfaces:**
- Consumes: tunnel configuration entry from Task 1.
- Produces: operator-selected native OS task/service manager running the SSH client; no mandatory systemd user service. Windows service wrapper and autossh are optional components, not built-in OpenSSH behavior.

- [x] **Step 1: Write the guide with concrete prerequisites and values.**

Document placeholders as explicit examples the operator must replace, never as runnable secrets. Define one distinct fixed central loopback port per home machine. Require OpenCode to listen on `127.0.0.1` at the home port and API auth to remain configured. Explain that port forwarding is home→central loopback only.

- [x] **Step 2: Add SSH client configuration.**

Provide a `~/.ssh/config` example with a named alias, central hostname/port/user, dedicated identity file, `IdentitiesOnly yes`, `ExitOnForwardFailure yes`, `ServerAliveInterval 30`, `ServerAliveCountMax 3`, and strict host-key checking using a managed `known_hosts` entry. Do not use `StrictHostKeyChecking no`, accept-new as a substitute for verified provisioning, or expose key contents.

- [x] **Step 3: Describe Windows process recovery.**

Document Windows OpenSSH Client `ssh.exe` launched at startup by Task Scheduler with a non-interactive account and restart-on-failure settings. State that Task Scheduler does not prove tunnel health. Explain SCM restart policies only supervise a registered service; `ssh.exe` requires a service wrapper that owns/monitors it. Clarify logon/profile/keys/known_hosts behavior and that `ssh-agent` is not the tunnel supervisor.

- [x] **Step 4: Describe Linux recovery without a user-service dependency.**

Use a Linux system-level service manager as the systemd example; mention OpenRC/distro equivalent as platform-specific alternatives. State that `network-online.target` is not proof of internet reachability. Explain user-service login/lingering limitations, cron `@reboot` is not a supervisor, and network dispatch hooks do not monitor the process.

- [x] **Step 5: Explain OpenSSH and optional autossh accurately.**

Distinguish protocol, client `ssh`, server `sshd`, and `ssh-agent`. Explain keepalive detects some dead connections but does not reconnect; `ExitOnForwardFailure` only guards initial forward setup. `autossh` is external and still requires native boot supervision. Avoid absolute recovery guarantees.

- [x] **Step 6: Document central-side account/key restrictions as a hard prerequisite.**

Give an operator checklist, not an unverified universal copy-paste `sshd_config`: separate account/key; no shell/PTY/commands; `AllowTcpForwarding remote` (or equivalent supported by installed OpenSSH); `PermitListen 127.0.0.1:<port>` when available; restrict authorized key with `restrict` plus only required `port-forwarding` / exact `permitlisten` allowance; account-level forwarding restrictions; `GatewayPorts no`. Explain option interactions/version support must be tested because restrictive key options may also disable forwarding. Do not claim access isolation until the exact effective configuration is tested.

- [x] **Step 7: Add registry example and operator verification/rollback.**

Example uses:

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

State that the central port must be unique per workstation, API password must be provided to the bot through its normal secret mechanism, and no `fallbackUrl` should be configured. Include OS-appropriate task/service status and logs, `ss -ltn` on central host proving only `127.0.0.1:<port>`, API health/project listing, negative external-interface reachability, outage and reboot tests, key revocation, manager disable, and removal steps. Preserve SSH host-key verification.

- [x] **Step 8: Review for risky commands and misleading guarantees.**

Check that every privileged server-side operation is explicitly operator-run, no generated key is automatically installed, no public bind or weak host-key setting appears, and the guide clearly states runtime support is not verified until the acceptance checks pass.

## Task 3: Keep English/Russian multi-server docs and product scope aligned

**Files:**
- Modify: `docs/MULTI_SERVER.md`
- Modify: `docs/MULTI_SERVER_RU.md`
- Modify: `PRODUCT.md`

**Interfaces:**
- Consumes: setup guide from Task 2.
- Produces: consistent product and localized documentation; no unsupported tunnel management claims.

- [x] **Step 1: Link the setup guide from both multi-server documents.**

Explain that this is externally supervised SSH transport; bot lifecycle management remains external. Keep `management.mode: "tunnel"` explicitly unsupported and advise `management.mode: "external"` for the home OpenCode server entry.

- [x] **Step 2: Update the task list accurately.**

Mark only cross-platform recovery guidance as documented, not runtime-enabled or tested. Keep bot-managed tunnel lifecycle, automated restricted-account provisioning, and production runtime verification unchecked until actually delivered and verified.

- [x] **Step 3: Cross-check language parity.**

Verify Russian text preserves the no-router-port, loopback-only, least-privilege account, strict host-key, no-secret-in-registry, and no public fallback requirements.

## Task 4: Validate documentation and current application behavior

**Files:**
- Verify: `docs/ssh-reverse-tunnel/README.md`, `docs/MULTI_SERVER.md`, `docs/MULTI_SERVER_RU.md`, `PRODUCT.md`
- Verify: registry test and existing quality checks

- [x] **Step 1: Run focused registry tests.**

Run: `npm test -- --run tests/server/registry.test.ts`

Expected: registry suite passes; no feature runtime is claimed tested.

- [x] **Step 2: Run project quality checks.**

Run:

```bash
npm test
npm run build
npm run lint
git diff --check
```

Expected: all commands exit zero. If dependencies are unavailable, record that blocker; do not install packages or alter manifests without checking shared dependency impacts.

- [x] **Step 3: Perform static security review of docs.**

Search changed docs for `StrictHostKeyChecking no`, wildcard `0.0.0.0` listener examples, keys/secrets, public fallback recommendations, and unsupported claims. Expected: none; all secret examples use placeholders only.

- [x] **Step 4: Report implementation boundary.**

Report exactly whether the result is documentation/setup support only; do not claim production tunnel, account restrictions, OpenCode API/SSE, or reconnect behavior verified unless a controlled real OpenSSH environment was available and tested.

## Self-review

- Spec coverage: network design and loopback constraints → Tasks 1–2; dedicated key and host-key safety → Task 2; client reconnect service → Task 2; registry integration → Tasks 1–3; outage/fallback safety → Tasks 2–4; tests and security review → Task 4.
- Windows and Linux recovery comparisons are represented in Task 2; no standalone `systemd --user` dependency remains. Recovery claims are limited to process-manager restart behavior and explicitly caveated.
- Scope: this plan is one deployable documentation/setup increment; SSH account provisioning and bot-managed tunnel support remain separately gated.
- No dependency, schema, or source changes are planned unless Task 1 proves current registry behavior insufficient; that discovery requires revising the plan before implementation.
- No placeholders are used as task instructions; angle-bracket values in config are illustrative values that must be replaced by an operator.
