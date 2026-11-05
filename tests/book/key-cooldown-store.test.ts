import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyCooldownStore, KeyCooldownStoreError } from "../../src/book/key-cooldown-store.js";

const UNTIL_MS = Date.now() + 24 * 60 * 60 * 1000;
const UNTIL = new Date(UNTIL_MS).toISOString();
const RECORD = { cooldownUntil: UNTIL, source: "retry-after" as const };

describe("KeyCooldownStore", () => {
  let dir: string;
  let filePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "kcs-"));
    filePath = path.join(dir, "cooldowns", "book-key-cooldowns.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("treats a key as eligible again at exactly its expiry", async () => {
    const store = new KeyCooldownStore(filePath);
    await store.recordCooldown("k1", RECORD);

    expect((await store.getAvailability("k1", UNTIL_MS - 1)).available).toBe(false);
    expect((await store.getAvailability("k1", UNTIL_MS)).available).toBe(true);
    expect((await store.getAvailability("unknown", UNTIL_MS - 1)).available).toBe(true);
  });

  it("persists records atomically with restrictive modes and no key values", async () => {
    const store = new KeyCooldownStore(filePath);
    const result = await store.recordCooldown("k1", RECORD);

    expect(result.durable).toBe(true);
    const raw = await readFile(filePath, "utf8");
    expect(JSON.parse(raw)).toEqual({ version: 1, cooldowns: { k1: RECORD } });
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(filePath))).mode & 0o777).toBe(0o700);
    expect((await readdir(path.dirname(filePath))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("serializes concurrent writes so no record is lost", async () => {
    const store = new KeyCooldownStore(filePath);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) => store.recordCooldown(`k${index}`, RECORD)),
    );

    expect(results.every((result) => result.durable)).toBe(true);
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as { cooldowns: Record<string, unknown> };
    expect(Object.keys(persisted.cooldowns)).toHaveLength(20);
  });

  it("restores cooldowns after a restart", async () => {
    await new KeyCooldownStore(filePath).recordCooldown("k1", RECORD);

    const restarted = new KeyCooldownStore(filePath);
    expect((await restarted.getAvailability("k1", UNTIL_MS - 1)).available).toBe(false);
    expect((await restarted.getAvailability("k1", UNTIL_MS)).available).toBe(true);
  });

  it("fails closed on a corrupt file and never overwrites it", async () => {
    await new KeyCooldownStore(filePath).recordCooldown("k1", RECORD);
    await writeFile(filePath, "not json SECRET-EXCERPT", "utf8");

    const store = new KeyCooldownStore(filePath);
    await expect(store.getAvailability("k1", UNTIL_MS - 1)).rejects.toMatchObject({ reason: "corrupt" });
    await expect(store.recordCooldown("k2", RECORD)).rejects.toBeInstanceOf(KeyCooldownStoreError);
    expect(await readFile(filePath, "utf8")).toBe("not json SECRET-EXCERPT");
  });

  it("fails closed when cooldowns contain a corrupt record and never overwrites it", async () => {
    await mkdir(path.dirname(filePath), { recursive: true });
    const corruptContent = JSON.stringify({
      version: 1,
      cooldowns: { valid: RECORD, invalid: { cooldownUntil: "invalid-date", source: "unknown" } },
    });
    await writeFile(filePath, corruptContent, "utf8");

    const store = new KeyCooldownStore(filePath);
    await expect(store.getAvailability("valid", UNTIL_MS - 1)).rejects.toMatchObject({ reason: "corrupt" });
    await expect(store.recordCooldown("k3", RECORD)).rejects.toBeInstanceOf(KeyCooldownStoreError);
    expect(await readFile(filePath, "utf8")).toBe(corruptContent);
  });

  it("fails closed for all concurrent queries and writes when the file is corrupt", async () => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, "invalid json content", "utf8");

    const store = new KeyCooldownStore(filePath);
    const results = await Promise.allSettled([
      store.getAvailability("k1", UNTIL_MS - 1),
      store.getAvailability("k2", UNTIL_MS - 1),
      store.recordCooldown("k3", RECORD),
      store.recordCooldown("k4", RECORD),
    ]);

    expect(results.every((r) => r.status === "rejected")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") {
        expect(r.reason).toBeInstanceOf(KeyCooldownStoreError);
        expect((r.reason as KeyCooldownStoreError).reason).toBe("corrupt");
      }
    }
    expect(await readFile(filePath, "utf8")).toBe("invalid json content");
  });

  it("fails closed when the state file is unreadable instead of treating it as empty", async () => {
    await mkdir(filePath, { recursive: true });
    const store = new KeyCooldownStore(filePath);

    await expect(store.getAvailability("k1", UNTIL_MS - 1)).rejects.toMatchObject({ reason: "unreadable" });
  });

  it("keeps earlier entries when concurrent load and write start together", async () => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({ version: 1, cooldowns: { old: RECORD } }),
      "utf8",
    );
    const store = new KeyCooldownStore(filePath);

    await Promise.all([
      store.recordCooldown("k1", RECORD),
      store.getAvailability("old", UNTIL_MS - 1),
      store.recordCooldown("k2", RECORD),
    ]);

    const persisted = JSON.parse(await readFile(filePath, "utf8")) as { cooldowns: Record<string, unknown> };
    expect(Object.keys(persisted.cooldowns).sort()).toEqual(["k1", "k2", "old"]);
  });

  it("rejects a second writer while a live process holds the lock, without writing", async () => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(`${filePath}.lock`, String(process.pid), "utf8");
    const store = new KeyCooldownStore(filePath);

    await expect(store.recordCooldown("k1", RECORD)).rejects.toMatchObject({ reason: "locked" });
    await expect(stat(filePath)).rejects.toThrow();
  });

  it("takes over a stale lock left by a dead process", async () => {
    await mkdir(path.dirname(filePath), { recursive: true });
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid ?? 0;
    await writeFile(`${filePath}.lock`, String(deadPid), "utf8");
    const store = new KeyCooldownStore(filePath);

    expect((await store.recordCooldown("k1", RECORD)).durable).toBe(true);
    await expect(stat(`${filePath}.lock`)).rejects.toThrow();
  });

  it("keeps the key blocked in process and reports non-durable when the write fails", async () => {
    const blockedParent = path.join(dir, "not-a-directory");
    await writeFile(blockedParent, "file", "utf8");
    const store = new KeyCooldownStore(path.join(blockedParent, "store.json"));

    const result = await store.recordCooldown("k1", RECORD);

    expect(result.durable).toBe(false);
    expect((await store.getAvailability("k1", UNTIL_MS - 1)).available).toBe(false);
  });
});
