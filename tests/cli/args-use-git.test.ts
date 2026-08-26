import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/cli/args.js";

describe("cli/args use-git", () => {
  it("parses server add with --use-git", () => {
    const parsed = parseCliArgs([
      "server",
      "add",
      "her",
      "--use-git",
    ]);

    expect(parsed).toMatchObject({
      command: "server",
      serverAction: "add",
      serverIp: "her",
      useGit: true,
      showHelp: false,
    });
  });

  it("parses server add without --use-git by default", () => {
    const parsed = parseCliArgs([
      "server",
      "add",
      "her",
    ]);

    expect(parsed).toMatchObject({
      useGit: false,
    });
  });
});
