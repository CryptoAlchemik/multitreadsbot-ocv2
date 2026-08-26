import { spawn } from "node:child_process";

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

export interface CommandOutputEvent {
  readonly stream: "stdout" | "stderr";
  readonly text: string;
}

export interface CommandOptions {
  readonly onOutput?: (event: CommandOutputEvent) => void;
}

export interface CommandExecutor {
  execFile(file: string, args: readonly string[], options?: CommandOptions): Promise<CommandResult>;
}

export const defaultCommandExecutor: CommandExecutor = {
  execFile(file, args, options) {
    return new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(file, [...args], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      const timeout = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error(`Command timed out: ${file}`));
      }, 600_000);

      child.stdout.setEncoding("utf-8");
      child.stderr.setEncoding("utf-8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        options?.onOutput?.({ stream: "stdout", text: chunk });
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        options?.onOutput?.({ stream: "stderr", text: chunk });
      });
      child.on("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timeout);
        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }
        reject(new Error(stderr.trim() || `Command failed: ${file} exited with ${code ?? "unknown"}`));
      });
    });
  },
};
