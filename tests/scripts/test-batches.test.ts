import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const dryRun = (prefix: string, batchSize: string): string[] =>
  execFileSync("bash", ["scripts/test-batches.sh", "--dry-run", prefix], {
    encoding: "utf8",
    env: { ...process.env, TEST_BATCH_SIZE: batchSize },
  })
    .trim()
    .split("\n");

describe("scripts/test-batches.sh", () => {
  it("puts sorted files into batches of TEST_BATCH_SIZE", () => {
    const lines = dryRun("tests/scripts", "1");

    expect(lines).toEqual([
      "batch 1/2: tests/scripts/seed-topic-ledger.test.ts",
      "batch 2/2: tests/scripts/test-batches.test.ts",
    ]);
  });

  it("lists every test file exactly once, with a short last batch", () => {
    const lines = dryRun("tests/stt", "5");
    const listed = lines.flatMap((line) => line.replace(/^batch .*?: /, "").split(" "));

    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatch(/^batch 3\/3: /);
    expect(listed).toHaveLength(11);
    expect(new Set(listed).size).toBe(11);
  });
});
