import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  createServerConfigFromDefaults,
  deriveServerOnboardingDefaults,
} from "../../../src/server/onboarding/derive.js";
import { upsertServerConfig } from "../../../src/server/onboarding/registry-writer.js";

async function makeTempServersFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-onboarding-"));
  return path.join(dir, "servers.json");
}

describe("upsertServerConfig", () => {
  test("creates servers.json with the new server when missing", async () => {
    const filePath = await makeTempServersFile();
    const server = createServerConfigFromDefaults(
      deriveServerOnboardingDefaults({ ip: "203.0.113.10" }),
    );

    await upsertServerConfig({ filePath, server });

    const parsed = JSON.parse(await fs.readFile(filePath, "utf-8")) as {
      readonly defaultServerId: string;
      readonly servers: readonly unknown[];
    };
    expect(parsed.defaultServerId).toBe("server-203-0-113-10");
    expect(parsed.servers).toEqual([server]);
  });

  test("preserves existing default server and appends a new server", async () => {
    const filePath = await makeTempServersFile();
    await fs.writeFile(
      filePath,
      JSON.stringify({
        defaultServerId: "default",
        servers: [
          {
            id: "default",
            name: "Default",
            enabled: true,
            api: { url: "http://localhost:4096" },
            management: { mode: "stack", stackScript: "/x" },
          },
        ],
      }),
    );
    const server = createServerConfigFromDefaults(
      deriveServerOnboardingDefaults({ ip: "203.0.113.10" }),
    );

    await upsertServerConfig({ filePath, server });

    const parsed = JSON.parse(await fs.readFile(filePath, "utf-8")) as {
      readonly defaultServerId: string;
      readonly servers: readonly { readonly id: string }[];
    };
    expect(parsed.defaultServerId).toBe("default");
    expect(parsed.servers.map((item) => item.id)).toEqual([
      "default",
      "server-203-0-113-10",
    ]);
    expect(await fs.readFile(filePath, "utf-8")).toMatch(/\n$/);
  });

  test("rejects duplicate server ids unless allowUpdate is true", async () => {
    const filePath = await makeTempServersFile();
    const server = createServerConfigFromDefaults(
      deriveServerOnboardingDefaults({ ip: "203.0.113.10" }),
    );
    await upsertServerConfig({ filePath, server });

    await expect(upsertServerConfig({ filePath, server })).rejects.toThrow("already exists");
    await expect(upsertServerConfig({ filePath, server, allowUpdate: true })).resolves.toBeUndefined();
  });
});
