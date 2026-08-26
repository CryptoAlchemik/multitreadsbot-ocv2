import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runCli } from "../../src/cli.js";
import { addServer } from "../../src/server/onboarding/service.js";

vi.mock("../../src/server/onboarding/service.js", () => ({
  addServer: vi.fn(),
}));

const mockedAddServer = vi.mocked(addServer);

describe("cli server add", () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    mockedAddServer.mockReset();
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  test("calls onboarding service with parsed server add arguments", async () => {
    mockedAddServer.mockResolvedValue({
      success: true,
      dryRun: true,
      passwordEnv: "OPENCODE_SERVER_PROD_EU_1_PASSWORD",
      server: {
        id: "prod-eu-1",
        name: "Prod EU 1",
        enabled: true,
        api: { url: "https://203.0.113.10" },
        management: { mode: "stack", stackScript: "/stack.sh" },
      },
    });

    const exitCode = await runCli([
      "server",
      "add",
      "203.0.113.10",
      "--key",
      "/root/.ssh/k",
      "--id",
      "prod-eu-1",
      "--name",
      "Prod EU 1",
      "--dry-run",
      "--remote-bot",
      "new-token",
      "--remote-bot-token-env",
      "NEW_REMOTE_BOT_TOKEN",
    ]);

    expect(exitCode).toBe(0);
    expect(mockedAddServer).toHaveBeenCalledWith(
      {
        ip: "203.0.113.10",
        alias: undefined,
        sshKeyPath: "/root/.ssh/k",
        serverId: "prod-eu-1",
        serverName: "Prod EU 1",
        dryRun: true,
        remoteBotMode: "new-token",
        remoteBotTokenEnv: "NEW_REMOTE_BOT_TOKEN",
        useGit: false,
      },
      expect.objectContaining({ onProgress: expect.any(Function) })
    );
    expect(stdoutSpy).toHaveBeenCalledWith(expect.stringContaining("Server add dry-run: Prod EU 1"));
  });

  test("prints onboarding failure and returns invalid args exit code", async () => {
    mockedAddServer.mockResolvedValue({
      success: false,
      stage: "ssh_key_missing",
      error: "SSH key does not exist: /missing/key",
    });

    const exitCode = await runCli(["server", "add", "203.0.113.10", "--key", "/missing/key"]);

    expect(exitCode).toBe(2);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("ssh_key_missing"));
  });
});
