import { execFile } from "child_process";
import { promisify } from "util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("opencode-stack.sh", () => {
  it("returns JSON status", async () => {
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
  });
});
