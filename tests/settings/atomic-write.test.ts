import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileAtomically } from "../../src/settings/atomic-write.js";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "atomic-write-test-"));
  file = path.join(dir, "settings.json");
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("writeFileAtomically", () => {
  it("replaces the file content and leaves no temp files", async () => {
    await fs.writeFile(file, "OLD", "utf8");

    await writeFileAtomically(file, "NEW");

    expect(await fs.readFile(file, "utf8")).toBe("NEW");
    expect(await fs.readdir(dir)).toEqual(["settings.json"]);
  });

  it("keeps the previous file intact and removes the temp file when rename fails", async () => {
    await fs.writeFile(file, "OLD", "utf8");

    await expect(
      writeFileAtomically(file, "NEW", {
        rename: async () => {
          throw new Error("simulated crash between tmp and rename");
        },
      }),
    ).rejects.toThrow("simulated crash");

    expect(await fs.readFile(file, "utf8")).toBe("OLD");
    expect(await fs.readdir(dir)).toEqual(["settings.json"]);
  });
});
