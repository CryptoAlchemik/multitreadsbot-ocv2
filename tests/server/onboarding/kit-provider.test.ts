import { describe, expect, test, vi } from "vitest";
import type { CommandExecutor } from "../../../src/server/onboarding/executor.js";
import {
  DefaultOnboardingKitProvider,
  formatWizardEvent,
} from "../../../src/server/onboarding/kit-provider.js";

describe("DefaultOnboardingKitProvider", () => {
  test("runs server restore wizard over SSH and parses JSONL events", async () => {
    const events: unknown[] = [];
    const calls: Array<{ readonly file: string; readonly args: readonly string[] }> = [];
    const executor: CommandExecutor = {
      execFile: vi.fn(async (file, args, options) => {
        calls.push({ file, args });
        options?.onOutput?.({
          stream: "stdout",
          text: '{"ts":"2026-08-26T00:00:00.000Z","status":"ok","action":"inventory","detail":"components: 2"}\nnot-json\n',
        });
        options?.onOutput?.({
          stream: "stderr",
          text: '{"ts":"2026-08-26T00:00:01.000Z","status":"skipped","action":"restore-dry-run","detail":"bootstrap restore not executed"}\n',
        });
        return { stdout: "", stderr: "" };
      }),
    };
    const provider = new DefaultOnboardingKitProvider({ kitDir: "/opt/kit" });

    const result = await provider.runWizard(
      executor,
      {
        sshAlias: "her",
        selectionPath: "/opt/kit/restore-selection.json",
        credentialsPath: "/var/opt/opencode-stack-configs.tar.age",
        identityPath: "/root/key.txt",
        dryRun: true,
        serverAlias: "her",
        useGit: true,
      },
      (event) => events.push(event),
    );

    expect(result.ok).toBe(true);
    expect(events).toHaveLength(2);
    expect(result.events.map((event) => event.action)).toEqual(["inventory", "restore-dry-run"]);
    expect(calls[0]?.file).toBe("ssh");
    expect(calls[0]?.args).toEqual([
      "her",
      "cd '/opt/kit' && 'node' 'scripts/server-restore-wizard.mjs' '--jsonl-stdout' '--yes' '--selection' '/opt/kit/restore-selection.json' '--credentials' '/var/opt/opencode-stack-configs.tar.age' '--alias' 'her' '--identity' '/root/key.txt' '--git' '--dry-run'",
    ]);
  });

  test("quotes paths containing spaces and shell metacharacters in the wizard command", async () => {
    const calls: Array<readonly string[]> = [];
    const executor: CommandExecutor = {
      execFile: vi.fn(async (_file, args) => {
        calls.push(args);
        return { stdout: "", stderr: "" };
      }),
    };
    const provider = new DefaultOnboardingKitProvider({ kitDir: "/opt/my kit" });

    await provider.runWizard(
      executor,
      {
        sshAlias: "her",
        selectionPath: "/opt/sel'$(id).json",
        credentialsPath: "/var/creds.tar.age",
        dryRun: false,
      },
      () => undefined,
    );

    expect(calls[0]?.[1]).toBe(
      "cd '/opt/my kit' && 'node' 'scripts/server-restore-wizard.mjs' '--jsonl-stdout' '--yes' '--selection' '/opt/sel'\\''$(id).json' '--credentials' '/var/creds.tar.age'",
    );
  });

  test("returns failed result when wizard command rejects", async () => {
    const executor: CommandExecutor = {
      execFile: vi.fn(async () => {
        throw new Error("wizard failed");
      }),
    };
    const provider = new DefaultOnboardingKitProvider({ kitDir: "/opt/kit" });

    const result = await provider.runWizard(
      executor,
      {
        sshAlias: "her",
        selectionPath: "/opt/kit/restore-selection.json",
        credentialsPath: "/var/opt/opencode-stack-configs.tar.age",
        dryRun: false,
      },
      () => undefined,
    );

    expect(result).toMatchObject({ ok: false, error: "wizard failed" });
  });

  test("formats wizard events for existing progress streaming UX", () => {
    expect(formatWizardEvent({
      ts: "2026-08-26T00:00:00.000Z",
      status: "ok",
      action: "install",
      detail: "component-a, component-b",
    })).toBe("[install] component-a, component-b");
    expect(formatWizardEvent({
      ts: "2026-08-26T00:00:00.000Z",
      status: "ok",
      action: "bootstrap-output",
      detail: "restore started",
    })).toBe("restore started");
  });
});
