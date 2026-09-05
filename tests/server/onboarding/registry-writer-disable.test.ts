import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { disableServerBySshAlias } from "../../../src/server/onboarding/registry-writer.js";

async function makeTempServersFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-onboarding-"));
  return path.join(dir, "servers.json");
}

describe("disableServerBySshAlias", () => {
  test("disables only the remote server matched by SSH alias", async () => {
    // Given: local and remote ordered entries with a default server.
    const filePath = await makeTempServersFile();
    await fs.writeFile(
      filePath,
      JSON.stringify({
        defaultServerId: "default",
        servers: [
          { id: "default", name: "Local", enabled: true, api: { url: "http://localhost" }, management: { mode: "stack", stackScript: "/x" } },
          { id: "server-her", name: "Her", enabled: true, api: { url: "https://her" }, management: { mode: "stack", sshAlias: "her", stackScript: "/x" } },
        ],
      }),
    );

    // When: the remote alias is disabled.
    const disabled = await disableServerBySshAlias({ filePath, alias: "her" });

    // Then: ordering and default remain, only enabled changes.
    expect(disabled.id).toBe("server-her");
    expect(JSON.parse(await fs.readFile(filePath, "utf-8"))).toMatchObject({
      defaultServerId: "default",
      servers: [{ id: "default", enabled: true }, { id: "server-her", enabled: false }],
    });
  });
});
