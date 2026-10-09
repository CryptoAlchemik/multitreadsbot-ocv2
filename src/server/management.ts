import { execFile } from "child_process";
import { promisify } from "util";
import { assertValidSshAlias, quoteShellArg } from "./shell.js";
import type { ServerConfig } from "./types.js";

const execFileAsync = promisify(execFile);

export type ServerStackAction = "start" | "stop" | "restart" | "status";
export type ServerServiceAction = "start" | "stop" | "restart";

export interface ServerManagementResult {
  success: boolean;
  stdout?: string;
  stderr?: string;
  error?: string;
}

interface ExecFileLike {
  (file: string, args: string[], options: { timeout: number }): Promise<{
    stdout: string;
    stderr: string;
  }>;
}

export interface ServerManagementManagerDeps {
  execFile?: ExecFileLike;
  timeoutMs?: number;
}

export class ServerManagementManager {
  private readonly execFile: ExecFileLike;
  private readonly timeoutMs: number;

  constructor(deps: ServerManagementManagerDeps = {}) {
    this.execFile = deps.execFile ?? execFileAsync;
    this.timeoutMs = deps.timeoutMs ?? 30000;
  }

  async run(server: ServerConfig, action: ServerStackAction): Promise<ServerManagementResult> {
    if (server.management.mode === "external") {
      return { success: false, error: `Server ${server.id} is external-managed` };
    }

    if (server.management.mode !== "stack") {
      return {
        success: false,
        error: `Management mode ${server.management.mode} is not implemented in MVP`,
      };
    }

    const args = action === "status" ? ["status", "--json"] : [action];

    try {
      const result = server.management.sshAlias
        ? await this.execFile("ssh", [server.management.sshAlias, server.management.stackScript ?? "", ...args], {
            timeout: this.timeoutMs,
          })
        : await this.execFile(server.management.stackScript ?? "", args, { timeout: this.timeoutMs });

      return { success: true, stdout: result.stdout, stderr: result.stderr };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, error: message };
    }
  }

  async runService(
    server: ServerConfig,
    action: ServerServiceAction,
    serviceName: string,
  ): Promise<ServerManagementResult> {
    if (server.management.mode !== "stack") {
      return { success: false, error: `Server ${server.id} is not stack-managed` };
    }
    const stackAction = `${action}-service`;
    try {
      const result = server.management.sshAlias
        ? await this.execFile(
            "ssh",
            [server.management.sshAlias, server.management.stackScript ?? "", stackAction, serviceName],
            { timeout: this.timeoutMs },
          )
        : await this.execFile(server.management.stackScript ?? "", [stackAction, serviceName], {
            timeout: this.timeoutMs,
          });
      return { success: true, stdout: result.stdout, stderr: result.stderr };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  async runRestore(server: ServerConfig, serverAlias: string = server.id): Promise<ServerManagementResult> {
    if (server.management.mode !== "stack") {
      return { success: false, error: `Server ${server.id} is not stack-managed` };
    }

    const restoreKitRoot = server.management.restoreKitRoot ?? "/var/opt/opencode-stack-backup";
    const wizardArgs = ["node", "scripts/server-restore-wizard.mjs", "--yes", `--alias=${serverAlias}`];

    const shellCommand = `cd ${quoteShellArg(restoreKitRoot)} && ${wizardArgs.map(quoteShellArg).join(" ")}`;

    const sshAlias = server.management.sshAlias;
    if (sshAlias !== undefined) {
      assertValidSshAlias(sshAlias);
    }

    try {
      const result = sshAlias
        ? await this.execFile("ssh", [sshAlias, `bash -lc ${quoteShellArg(shellCommand)}`], {
            timeout: this.timeoutMs,
          })
        : await this.execFile("bash", ["-lc", shellCommand], { timeout: this.timeoutMs });
      return { success: true, stdout: result.stdout, stderr: result.stderr };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

export const serverManagementManager = new ServerManagementManager();
