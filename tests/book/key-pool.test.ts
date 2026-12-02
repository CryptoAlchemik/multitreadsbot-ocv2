import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GeminiKeyPoolConfigError,
  GEMINI_KEY_FILE_MAX_BYTES,
  loadGeminiKeyCatalog,
} from "../../src/book/key-pool.js";

const PRIMARY = "AIza-fake-primary-0000000000000000";
const POOL_ONE = "AIza-fake-pool-one-111111111111111";
const POOL_TWO = "AIza-fake-pool-two-222222222222222";
const ID_SECRET = "test-install-secret-0123456789abcdef";

function record(apiKey: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ gemini_api_key: apiKey, key_name: "fixture", ...extra });
}

describe("loadGeminiKeyCatalog", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "gkp-"));
    await chmod(dir, 0o700);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeKeyFile(name: string, content: string, mode = 0o600): Promise<void> {
    const filePath = path.join(dir, name);
    await writeFile(filePath, content);
    await chmod(filePath, mode);
  }

  it("disables the pool when the directory is unset and keeps only the primary key", async () => {
    const catalog = await loadGeminiKeyCatalog({ keysDir: "", primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.label)).toEqual(["Primary key"]);
    expect(catalog.entries[0].apiKey).toBe(PRIMARY);
    expect(catalog.skipped).toEqual([]);
  });

  it("loads pool keys from the configured directory with neutral labels", async () => {
    await writeKeyFile("zeta.json", record(POOL_TWO));
    await writeKeyFile("alpha.json", record(POOL_ONE));

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.label)).toEqual([
      "Primary key",
      "Key 1",
      "Key 2",
    ]);
    expect(catalog.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY, POOL_ONE, POOL_TWO]);
    expect(catalog.entries[0].isPrimary).toBe(true);
    expect(catalog.entries[1].isPrimary).toBe(false);
  });

  it("exposes stt_models per pool key and leaves keys without it unscoped for STT", async () => {
    await writeKeyFile("opted.json", record(POOL_ONE, { stt_models: ["gemini-3.5-transcribe"] }));
    await writeKeyFile("plain.json", record(POOL_TWO, { tts_models: ["gemini-2.5-flash-preview-tts"] }));

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.sttModels)).toEqual([
      [],
      ["gemini-3.5-transcribe"],
      [],
    ]);
  });

  it("skips a key file whose stt_models is not a string array", async () => {
    await writeKeyFile("bad.json", record(POOL_ONE, { stt_models: "gemini-3.5-transcribe" }));

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.label)).toEqual(["Primary key"]);
    expect(catalog.skipped).toEqual([{ index: 0, reason: "schema" }]);
  });

  it("drops pool keys equal to the primary key and duplicate pool keys", async () => {
    await writeKeyFile("a.json", record(PRIMARY));
    await writeKeyFile("b.json", record(POOL_ONE));
    await writeKeyFile("c.json", record(POOL_ONE));

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY, POOL_ONE]);
    expect(catalog.skipped.map((skip) => skip.reason)).toEqual(["duplicate", "duplicate"]);
  });

  it("excludes only the invalid candidate and reports a redacted reason", async () => {
    await writeKeyFile("a-good.json", record(POOL_ONE));
    await writeKeyFile("b-oauth.json", JSON.stringify({ client_id: "x", refresh_token: "secret-token" }));
    await writeKeyFile("c-unknown.json", record(POOL_TWO, { surprise: true }));
    await writeKeyFile("d-empty.json", record("   "));
    await writeKeyFile("e-type.json", record(POOL_TWO).replace(`"${POOL_TWO}"`, "42"));
    await writeKeyFile("f-broken.json", "{ not json SECRET-EXCERPT");
    await writeKeyFile("g-bom.json", `\uFEFF${record(POOL_TWO)}`);

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY, POOL_ONE, POOL_TWO]);
    expect(catalog.skipped).toEqual([
      { index: 1, reason: "oauth-shape" },
      { index: 2, reason: "unknown-field" },
      { index: 3, reason: "empty-key" },
      { index: 4, reason: "schema" },
      { index: 5, reason: "invalid-json" },
    ]);
    expect(JSON.stringify(catalog.skipped)).not.toContain("SECRET-EXCERPT");
  });

  it("rejects candidates with group or world permissions, oversize files, and symlinks", async () => {
    await writeKeyFile("a-open.json", record(POOL_ONE), 0o644);
    await writeKeyFile("b-big.json", `${record(POOL_TWO)}${" ".repeat(GEMINI_KEY_FILE_MAX_BYTES)}`);
    await writeKeyFile("real.json", record(POOL_TWO));
    await symlink(path.join(dir, "real.json"), path.join(dir, "c-link.json"));

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY, POOL_TWO]);
    expect(catalog.skipped.map((skip) => skip.reason)).toEqual([
      "permissions",
      "too-large",
      "symlink",
    ]);
    expect(catalog.skipped.map((skip) => skip.index)).toEqual([0, 1, 2]);
  });

  it("fails safely with a typed error when the directory is missing", async () => {
    const missing = path.join(dir, "does-not-exist");

    const error = await loadGeminiKeyCatalog({ keysDir: missing, primaryKey: PRIMARY, idSecret: ID_SECRET }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(GeminiKeyPoolConfigError);
    expect((error as GeminiKeyPoolConfigError).reason).toBe("dir-unavailable");
    expect(String(error)).not.toContain(PRIMARY);
    expect(String(error)).not.toContain(missing);
  });

  it("rejects a directory that is a symlink or group-writable", async () => {
    const real = path.join(dir, "real");
    const link = path.join(dir, "link");
    await mkdir(real, { mode: 0o700 });
    await symlink(real, link);

    const linkError = await loadGeminiKeyCatalog({ keysDir: link, primaryKey: PRIMARY, idSecret: ID_SECRET }).catch(
      (caught: unknown) => caught,
    );
    expect((linkError as GeminiKeyPoolConfigError).reason).toBe("dir-unsafe");

    await chmod(real, 0o770);
    const writableError = await loadGeminiKeyCatalog({ keysDir: real, primaryKey: PRIMARY, idSecret: ID_SECRET }).catch(
      (caught: unknown) => caught,
    );
    expect((writableError as GeminiKeyPoolConfigError).reason).toBe("dir-unsafe");
  });

  it("rebuilds the catalog when the primary key rotates", async () => {
    await writeKeyFile("a.json", record(POOL_ONE));

    const before = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });
    const after = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: POOL_TWO, idSecret: ID_SECRET });

    expect(before.entries[0].apiKey).toBe(PRIMARY);
    expect(after.entries[0].apiKey).toBe(POOL_TWO);
    expect(after.entries.map((entry) => entry.apiKey)).toEqual([POOL_TWO, POOL_ONE]);
  });

  it("gives stable opaque IDs that do not expose the key value", async () => {
    await writeKeyFile("a.json", record(POOL_ONE));

    const first = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });
    const second = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(first.entries[1].id).toBe(second.entries[1].id);
    expect(first.entries[1].id).not.toContain(POOL_ONE);
    expect(first.entries[1].id).not.toBe(first.entries[0].id);
  });

  it("derives IDs from a secret so they cannot be recomputed from the key alone", async () => {
    await writeKeyFile("a.json", record(POOL_ONE));
    const unsalted = createHash("sha256").update(POOL_ONE).digest("hex").slice(0, 16);

    const withSecret = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });
    const otherSecret = await loadGeminiKeyCatalog({
      keysDir: dir,
      primaryKey: PRIMARY,
      idSecret: "another-install-secret",
    });

    expect(withSecret.entries[1].id).not.toBe(unsalted);
    expect(withSecret.entries[1].id).not.toBe(otherSecret.entries[1].id);
  });

  it("labels a directory entry that is not a regular file as too-large, not as a schema error", async () => {
    await mkdir(path.join(dir, "dir-as-key.json"), { mode: 0o700 });

    const catalog = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(catalog.skipped).toEqual([{ index: 0, reason: "too-large" }]);
  });

  it("drops a key whose file was removed without a restart", async () => {
    await writeKeyFile("a.json", record(POOL_ONE));
    const before = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });
    await rm(path.join(dir, "a.json"));

    const after = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(before.entries.map((entry) => entry.apiKey)).toContain(POOL_ONE);
    expect(after.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY]);
  });

  it("picks up a changed key file without a restart", async () => {
    await writeKeyFile("a.json", record(POOL_ONE));
    await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });
    await writeKeyFile("a.json", record(POOL_TWO));

    const after = await loadGeminiKeyCatalog({ keysDir: dir, primaryKey: PRIMARY, idSecret: ID_SECRET });

    expect(after.entries.map((entry) => entry.apiKey)).toEqual([PRIMARY, POOL_TWO]);
  });
});
