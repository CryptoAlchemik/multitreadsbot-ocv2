import { describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../../src/server/types.js";

describe("server/management", () => {
  it("runs local stack commands with execFile", async () => {
    const execFile = vi.fn().mockResolvedValue({ stdout: "ok", stderr: "" });
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "local",
      name: "Local",
      enabled: true,
      api: { url: "http://127.0.0.1:4416" },
      management: { mode: "stack", stackScript: "/opt/stack.sh" },
    };

    const result = await manager.run(server, "restart");

    expect(result).toEqual({ success: true, stdout: "ok", stderr: "" });
    expect(execFile).toHaveBeenCalledWith(
      "/opt/stack.sh",
      ["restart"],
      expect.objectContaining({ timeout: 30000 }),
    );
  });

  it("runs remote stack commands through ssh alias", async () => {
    const execFile = vi.fn().mockResolvedValue({ stdout: "ok", stderr: "" });
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
    };

    await manager.run(server, "status");

    expect(execFile).toHaveBeenCalledWith(
      "ssh",
      ["staging-box", "/opt/stack.sh", "status", "--json"],
      expect.objectContaining({ timeout: 30000 }),
    );
  });

  it("runs a named service command through the remote server stack script", async () => {
    const execFile = vi.fn().mockResolvedValue({ stdout: "ok", stderr: "" });
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: { mode: "stack", sshAlias: "staging-box", stackScript: "/opt/stack.sh" },
    };

    const result = await manager.runService(server, "restart", "agentmemory");

    expect(result).toEqual({ success: true, stdout: "ok", stderr: "" });
    expect(execFile).toHaveBeenCalledWith(
      "ssh",
      ["staging-box", "/opt/stack.sh", "restart-service", "agentmemory"],
      expect.objectContaining({ timeout: 30000 }),
    );
  });

  it("runs onboarding through the selected server restore kit with the requested alias", async () => {
    const execFile = vi.fn().mockResolvedValue({ stdout: "report: /tmp/report.md", stderr: "" });
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "staging",
      name: "Staging",
      enabled: true,
      api: { url: "https://staging.example.com" },
      management: {
        mode: "stack",
        sshAlias: "staging-box",
        stackScript: "/opt/stack.sh",
        restoreKitRoot: "/var/opt/opencode-stack-backup",
      },
    };

    const result = await manager.runRestore(server, "blue-server");

    expect(result).toEqual({ success: true, stdout: "report: /tmp/report.md", stderr: "" });
    expect(execFile).toHaveBeenCalledWith(
      "ssh",
      [
        "staging-box",
        "bash -lc 'cd '\\''/var/opt/opencode-stack-backup'\\'' && '\\''node'\\'' '\\''scripts/server-restore-wizard.mjs'\\'' '\\''--yes'\\'' '\\''--alias=blue-server'\\'''",
      ],
      expect.objectContaining({ timeout: 30000 }),
    );
  });

  it("quotes a restore kit root containing spaces for local execution", async () => {
    const execFile = vi.fn().mockResolvedValue({ stdout: "", stderr: "" });
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "local",
      name: "Local",
      enabled: true,
      api: { url: "http://127.0.0.1:4416" },
      management: { mode: "stack", restoreKitRoot: "/srv/my kit" },
    };

    await manager.runRestore(server, "blue-server");

    expect(execFile).toHaveBeenCalledWith(
      "bash",
      [
        "-lc",
        "cd '/srv/my kit' && 'node' 'scripts/server-restore-wizard.mjs' '--yes' '--alias=blue-server'",
      ],
      expect.objectContaining({ timeout: 30000 }),
    );
  });

  it("rejects an SSH alias with shell metacharacters without running ssh", async () => {
    const execFile = vi.fn();
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "evil",
      name: "Evil",
      enabled: true,
      api: { url: "https://evil.example.com" },
      management: { mode: "stack", sshAlias: "a;id", stackScript: "/opt/stack.sh" },
    };

    await expect(manager.runRestore(server, "blue-server")).rejects.toThrow("Invalid SSH alias: a;id");
    expect(execFile).not.toHaveBeenCalled();
  });

  it("rejects external-managed lifecycle commands", async () => {
    const execFile = vi.fn();
    const { ServerManagementManager } = await import("../../src/server/management.js");
    const manager = new ServerManagementManager({ execFile });
    const server: ServerConfig = {
      id: "prod",
      name: "Production",
      enabled: true,
      api: { url: "https://prod.example.com" },
      management: { mode: "external" },
    };

    const result = await manager.run(server, "restart");

    expect(result.success).toBe(false);
    expect(result.error).toContain("external-managed");
    expect(execFile).not.toHaveBeenCalled();
  });
});
