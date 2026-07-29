import { execFile } from "child_process";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { promisify } from "util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("opencode-stack.sh", () => {
  it(
    "returns JSON status",
    async () => {
      const { stdout } = await execFileAsync("./opencode-stack.sh", ["status", "--json"], {
        timeout: 10000,
      });

      const parsed = JSON.parse(stdout) as {
        appName?: string;
        services?: Array<{ id?: string }>;
      };

      expect(parsed).toMatchObject({ appName: "opencode-stack" });
      expect(Array.isArray(parsed.services)).toBe(true);
      expect(parsed.services?.some((service) => service.id === "opencode-server")).toBe(true);
    },
    15000,
  );

  it("sources quoted values from the configured stack env file", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "opencode-stack-test-"));
    const envFile = join(tempRoot, "stack.env");
    const fileStateDir = join(tempRoot, "state from file");
    const fileLogDir = join(tempRoot, "logs from file");

    try {
      await writeFile(
        envFile,
        `STATE_DIR="${fileStateDir}"\nLOG_DIR="${fileLogDir}"\nOPENCODE_SERVER_PASSWORD="test value with spaces"\n`,
        { mode: 0o600 },
      );

      const { stdout } = await execFileAsync("./opencode-stack.sh", ["status", "--json"], {
        env: {
          ...process.env,
          OPENCODE_STACK_ENV_FILE: envFile,
        },
        timeout: 10000,
      });

      const parsed = JSON.parse(stdout) as { stateDir?: string };
      expect(parsed.stateDir).toBe(fileStateDir);
    } finally {
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  it("keeps explicit caller values ahead of stack env file values", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "opencode-stack-test-"));
    const envFile = join(tempRoot, "stack.env");
    const callerStateDir = join(tempRoot, "state from caller");
    const callerLogDir = join(tempRoot, "logs from caller");

    try {
      await writeFile(
        envFile,
        `STATE_DIR="${join(tempRoot, "state from file")}"\nLOG_DIR="${join(tempRoot, "logs from file")}"\nCLI_TG_ENABLED=1\n`,
        { mode: 0o600 },
      );

      const { stdout } = await execFileAsync("./opencode-stack.sh", ["status", "--json"], {
        env: {
          ...process.env,
          OPENCODE_STACK_ENV_FILE: envFile,
          STATE_DIR: callerStateDir,
          LOG_DIR: callerLogDir,
          CLI_TG_ENABLED: "0",
        },
        timeout: 10000,
      });

      const parsed = JSON.parse(stdout) as {
        stateDir?: string;
        services?: Array<{ enabled?: boolean; id?: string }>;
      };
      expect(parsed.stateDir).toBe(callerStateDir);
      expect(parsed.services?.some((service) => service.id === "cli-tg-bot")).toBe(false);
    } finally {
      await rm(tempRoot, { force: true, recursive: true });
    }
  });

  it("loads service composition from the configured services file", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "opencode-stack-test-"));
    const servicesFile = join(tempRoot, "opencode-stack.services.conf");

    try {
      await writeFile(
        servicesFile,
        [
          'OPENCODE_ENABLED="0"',
          'OPENCHAMBER_ENABLED="0"',
          'AGENTMEMORY_ENABLED="1"',
          'REWIND_ENABLED="1"',
          'TELEGRAM_BOT_ENABLED="0"',
          'CLI_PROXY_ENABLED="0"',
          'CLI_TG_ENABLED="0"',
        ].join("\n"),
      );

      const { stdout } = await execFileAsync("./opencode-stack.sh", ["status", "--json"], {
        env: {
          ...process.env,
          OPENCODE_STACK_SERVICES_CONFIG: servicesFile,
        },
        timeout: 10000,
      });

      const parsed = JSON.parse(stdout) as {
        services?: Array<{ id?: string }>;
      };
      expect(parsed.services?.map((service) => service.id)).toEqual([
        "supervisor",
        "agentmemory",
        "opencode-rewind",
      ]);
    } finally {
      await rm(tempRoot, { force: true, recursive: true });
    }
  });
});
