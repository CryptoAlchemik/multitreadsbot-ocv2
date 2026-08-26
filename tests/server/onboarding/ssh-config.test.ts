import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  findSshAlias,
  writeManagedSshAlias,
} from "../../../src/server/onboarding/ssh-config.js";

async function makeTempConfigFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ssh-config-test-"));
  return path.join(dir, "config");
}

describe("ssh-config", () => {
  test("findSshAlias returns found=false when file does not exist", async () => {
    const result = await findSshAlias("non-existent", "/non/existent/path");
    expect(result.found).toBe(false);
  });

  test("findSshAlias finds existing host entry and parses properties", async () => {
    const configPath = await makeTempConfigFile();
    const content = [
      "Host existing-server",
      "  HostName 198.51.100.25",
      "  User root",
      '  IdentityFile "~/.ssh/id_ed25519"',
      "",
      "Host other-server",
      "  HostName 198.51.100.26",
    ].join("\n");
    await fs.writeFile(configPath, content, "utf-8");

    const result = await findSshAlias("existing-server", configPath);
    expect(result).toEqual({
      found: true,
      alias: "existing-server",
      hostName: "198.51.100.25",
      user: "root",
      identityFile: path.join(os.homedir(), ".ssh/id_ed25519"),
    });
  });

  test("findSshAlias returns found=false for unknown host in existing config", async () => {
    const configPath = await makeTempConfigFile();
    await fs.writeFile(configPath, "Host some-host\n  HostName 1.2.3.4\n", "utf-8");

    const result = await findSshAlias("unknown-host", configPath);
    expect(result.found).toBe(false);
  });

  test("writeManagedSshAlias writes managed block and updates it cleanly", async () => {
    const configPath = await makeTempConfigFile();

    await writeManagedSshAlias(configPath, "my-server", "203.0.113.50", "/keys/my_key");
    let content = await fs.readFile(configPath, "utf-8");
    expect(content).toContain("Host my-server");
    expect(content).toContain("HostName 203.0.113.50");
    expect(content).toContain("IdentityFile /keys/my_key");

    // Update with new IP/key
    await writeManagedSshAlias(configPath, "my-server", "203.0.113.51", "/keys/new_key");
    content = await fs.readFile(configPath, "utf-8");
    expect(content).toContain("HostName 203.0.113.51");
    expect(content).not.toContain("203.0.113.50");
    // Ensure block is not duplicated
    expect(content.match(/# opencode-telegram-group-topics-bot my-server BEGIN/g)).toHaveLength(1);
  });
});
