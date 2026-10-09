import { describe, expect, it, vi } from "vitest";
import { runBiohackingFailoverCheck } from "../../src/server-monitor/failover.js";

describe("server-monitor/failover", () => {
  it("runs failover check and status commands, returning combined output", async () => {
    const execFileMock = vi
      .fn()
      .mockResolvedValueOnce({
        stdout: "Running failover check...\n",
        stderr: "",
      })
      .mockResolvedValueOnce({
        stdout: "Current State: primary\nFailures count: 0 / 3\n",
        stderr: "",
      });

    const result = await runBiohackingFailoverCheck({
      scriptPath: "/usr/local/bin/biohacking-failover.sh",
      execFile: execFileMock,
    });

    expect(result.success).toBe(true);
    expect(result.output).toContain("Running failover check...");
    expect(result.output).toContain("Current State: primary");
    expect(execFileMock).toHaveBeenCalledWith(
      "/usr/local/bin/biohacking-failover.sh",
      ["check"],
      expect.objectContaining({ timeout: 20000 }),
    );
    expect(execFileMock).toHaveBeenCalledWith(
      "/usr/local/bin/biohacking-failover.sh",
      ["--status"],
      expect.objectContaining({ timeout: 10000 }),
    );
  });

  it("handles failure when script execution fails", async () => {
    const execFileMock = vi.fn().mockRejectedValue(new Error("Script crashed with code 1"));

    const result = await runBiohackingFailoverCheck({
      scriptPath: "/usr/local/bin/biohacking-failover.sh",
      execFile: execFileMock,
    });

    expect(result.success).toBe(false);
    expect(result.output).toContain("Script crashed with code 1");
  });
});
