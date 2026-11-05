import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  __resetSettingsForTests,
  loadSettings,
  getGlobalTtsGeminiKeyId,
  setGlobalTtsGeminiKeyId,
  getTtsSelection,
  updateTtsSelection,
  isTtsEnabled,
  setTtsEnabled,
  getSettingsFilePath,
} from "../../src/settings/manager.js";

describe("global TTS Gemini key ID settings", () => {
  let tmpDir: string;
  const originalEnvHome = process.env.OPENCODE_DIR;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-settings-test-"));
    process.env.OPENCODE_DIR = tmpDir;
    __resetSettingsForTests();
  });

  afterEach(async () => {
    if (originalEnvHome !== undefined) {
      process.env.OPENCODE_DIR = originalEnvHome;
    } else {
      delete process.env.OPENCODE_DIR;
    }
    __resetSettingsForTests();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("defaults to undefined", () => {
    expect(getGlobalTtsGeminiKeyId()).toBeUndefined();
  });

  it("sets, reads, and clears global key ID", async () => {
    await setGlobalTtsGeminiKeyId("a1b2c3d4e5f60718");
    expect(getGlobalTtsGeminiKeyId()).toBe("a1b2c3d4e5f60718");

    await setGlobalTtsGeminiKeyId(undefined);
    expect(getGlobalTtsGeminiKeyId()).toBeUndefined();
  });

  it("validates and bounds the key ID", async () => {
    // Valid bounded string
    await setGlobalTtsGeminiKeyId("  valid_key-id_123  ");
    expect(getGlobalTtsGeminiKeyId()).toBe("valid_key-id_123");

    // Rejects empty / whitespace-only string
    await setGlobalTtsGeminiKeyId("   ");
    expect(getGlobalTtsGeminiKeyId()).toBeUndefined();

    // Rejects string longer than 64 characters
    const tooLong = "x".repeat(65);
    await setGlobalTtsGeminiKeyId(tooLong);
    expect(getGlobalTtsGeminiKeyId()).toBeUndefined();
  });

  it("persists to disk and reloads cleanly", async () => {
    await setGlobalTtsGeminiKeyId("fedcba9876543210");
    expect(getGlobalTtsGeminiKeyId()).toBe("fedcba9876543210");

    // Verify raw file content
    const raw = await fs.readFile(getSettingsFilePath(), "utf8");
    const json = JSON.parse(raw);
    expect(json.globalTtsGeminiKeyId).toBe("fedcba9876543210");
    // Ensure no secrets, labels, or scope pollution
    expect(json.global?.globalTtsGeminiKeyId).toBeUndefined();
    expect(raw).not.toContain("apiKey");
    expect(raw).not.toContain("Primary key");

    // Clear in-memory and reload from disk
    __resetSettingsForTests();
    expect(getGlobalTtsGeminiKeyId()).toBeUndefined();

    await loadSettings();
    expect(getGlobalTtsGeminiKeyId()).toBe("fedcba9876543210");
  });

  it("isolates global key ID from scoped TTS selections and vice versa", async () => {
    await setGlobalTtsGeminiKeyId("key1234567890abc");

    // Mutating scoped selection does not touch global key ID
    updateTtsSelection({ provider: "gemini", geminiVoice: "Puck" }, "chat:123:456");
    setTtsEnabled(true, "chat:123:456");

    expect(getGlobalTtsGeminiKeyId()).toBe("key1234567890abc");
    const scoped = getTtsSelection("chat:123:456");
    expect(scoped.geminiVoice).toBe("Puck");
    expect(isTtsEnabled("chat:123:456")).toBe(true);

    // Global TTS key ID update does not mutate scoped selections
    await setGlobalTtsGeminiKeyId("newkey9999999999");
    expect(getTtsSelection("chat:123:456").geminiVoice).toBe("Puck");
    expect(isTtsEnabled("chat:123:456")).toBe(true);
  });
});
