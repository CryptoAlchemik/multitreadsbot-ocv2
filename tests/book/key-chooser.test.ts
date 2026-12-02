import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Context } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config.js";
import { KeyCooldownStore } from "../../src/book/key-cooldown-store.js";
import { buildKeyChooserKeyboard, formatKeyLabel, keyCallbackData } from "../../src/book/key-menu.js";
import { handleBookCallback } from "../../src/book/callbacks.js";
import { buildBookMenuKeyboard, getBookKeyButtonLabel } from "../../src/book/menu.js";
import { SUPPORTED_LOCALES, t } from "../../src/i18n/index.js";
import { resetBookProgressState, saveBook, getBook } from "../../src/book/progress.js";
import type { BookState } from "../../src/book/types.js";
import { keyIdFor } from "../helpers/key-id.js";
import {
  BookGeminiKeyUnavailableError,
  keyStore,
  loadCatalogForConfig,
  resetKeyGateStateForTests,
  resolveBookKeyLease,
} from "../../src/book/key-gate.js";

// Selection writes the cooldown/store only on 429, never here; keep the shared store off the app home.
vi.mock("../../src/book/key-gate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/key-gate.js")>();
  const { mkdtempSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { KeyCooldownStore: Store } = await import("../../src/book/key-cooldown-store.js");
  const store = new Store(path.join(mkdtempSync(path.join(os.tmpdir(), "chooser-keys-")), "cooldowns.json"));
  return { ...actual, keyStore: () => store };
});

vi.mock("../../src/book/flow.js", () => ({
  runBookFlow: vi.fn(),
  abortBookFlow: vi.fn(),
  isBookFlowRunning: vi.fn().mockReturnValue(false),
}));

const PRIMARY = "AIza-fake-chooser-primary-11111111";
const POOL_KEY = "AIza-fake-chooser-pool-22222222";
const OTHER_POOL_KEY = "AIza-fake-chooser-other-33333333";
const NOW = Date.parse("2026-11-05T10:00:00.000Z");

describe("key chooser", () => {
  let dir: string;
  let store: KeyCooldownStore;
  let savedPrimary: string;
  let savedKeysDir: string;
  let savedTimezone: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "chooser-"));
    store = new KeyCooldownStore(path.join(dir, "cooldowns.json"));
    savedPrimary = config.tts.geminiApiKey;
    savedKeysDir = config.tts.geminiKeysDir;
    savedTimezone = config.timezone;
    resetKeyGateStateForTests();
    process.env.OPENCODE_TELEGRAM_HOME = dir;
    config.tts.geminiApiKey = PRIMARY;
    config.tts.geminiKeysDir = "";
    config.timezone = "UTC";
    resetBookProgressState();
  });

  afterEach(async () => {
    config.tts.geminiApiKey = savedPrimary;
    config.tts.geminiKeysDir = savedKeysDir;
    config.timezone = savedTimezone;
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await rm(dir, { recursive: true, force: true });
  });

  function makeBook(overrides: Partial<BookState> = {}): BookState {
    return {
      id: "b1",
      chatId: 100,
      threadId: 200,
      userId: 42,
      title: "Book",
      format: "txt",
      sourcePath: "",
      voice: null,
      chapters: [],
      nextChapterIndex: 0,
      awaitingContinue: false,
      updatedAt: NOW,
      ...overrides,
    };
  }

  it("builds the callback payload from the stable key id, never a key value", () => {
    expect(keyCallbackData("b1", "0123456789abcdef")).toBe("book:b1:k:0123456789abcdef");
    expect(keyCallbackData("b1", "0123456789abcdef")).not.toContain("AIza");
  });

  it("labels a cooling key with its exact time in the configured timezone", () => {
    config.timezone = "UTC";
    const label = formatKeyLabel("Key 1", false, {
      cooldownUntil: "2026-11-05T12:30:00.000Z",
      source: "retry-after",
    });

    expect(label).toContain("Key 1");
    expect(label).toContain("12:30:00");
    expect(label).not.toContain("ESTIMATED");
  });

  it("marks the 60-minute fallback as ESTIMATED", () => {
    const label = formatKeyLabel("Key 1", false, {
      cooldownUntil: "2026-11-05T11:00:00.000Z",
      source: "estimated",
    });

    expect(label).toContain("ESTIMATED");
  });

  it("shows the primary key and marks the book's selection", async () => {
    const keyboard = await buildKeyChooserKeyboard(makeBook(), store, NOW);
    const labels = keyboard.inline_keyboard.flat().map((button) => button.text);

    expect(labels.some((text) => text.includes("✅"))).toBe(true);
  });

  it("selects a pool key for the book through its callback", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    saveBook(makeBook());
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    const ctx = makeContext(keyCallbackData("b1", poolId));

    expect(await handleBookCallback(ctx)).toBe(true);

    expect(getBook("b1")?.geminiKeyId).toBe(poolId);
  });

  it("rotates to another eligible key and persists the per-book selection", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    saveBook(makeBook());
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBe(poolId);
    expect(ctx.api.editMessageText).toHaveBeenCalled();
  });

  it("reports unavailable without changing selection when there is no alternate key", async () => {
    saveBook(makeBook());
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ show_alert: true, text: t("book.key.no_alternative") }),
    );
  });

  it("does not rotate a single configured primary without an explicit catalog primary marker", async () => {
    config.tts.geminiApiKey = "";
    config.tts.geminiKeysDir = path.join(dir, "only-pool");
    await mkdir(config.tts.geminiKeysDir, { recursive: true, mode: 0o700 });
    const onlyKeyFile = path.join(config.tts.geminiKeysDir, "only.json");
    await writeFile(onlyKeyFile, JSON.stringify({ gemini_api_key: PRIMARY }));
    await chmod(onlyKeyFile, 0o600);
    saveBook(makeBook());
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ show_alert: true, text: t("book.key.no_alternative") }),
    );
  });

  it("rotates from the implicit first key to another key without an explicit primary marker", async () => {
    config.tts.geminiApiKey = "";
    config.tts.geminiKeysDir = path.join(dir, "multiple-pool");
    await mkdir(config.tts.geminiKeysDir, { recursive: true, mode: 0o700 });
    for (const [name, key] of [["first", PRIMARY], ["second", POOL_KEY]] as const) {
      const keyFile = path.join(config.tts.geminiKeysDir, `${name}.json`);
      await writeFile(keyFile, JSON.stringify({ gemini_api_key: key }));
      await chmod(keyFile, 0o600);
    }
    const catalog = await loadCatalogForConfig();
    const implicitCurrent = catalog.entries[0];
    expect(implicitCurrent).toBeDefined();
    expect(catalog.entries.some((entry) => entry.isPrimary)).toBe(false);
    saveBook(makeBook());
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).not.toBe(implicitCurrent.id);
    expect(getBook("b1")?.geminiKeyId).toBe(catalog.entries[1]?.id);
  });

  it("does not rotate to a cooling alternative", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    await keyStore().recordCooldown(poolId, { cooldownUntil: new Date(Date.now() + 60_000).toISOString(), source: "retry-after" });
    saveBook(makeBook());
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ show_alert: true, text: t("book.key.no_alternative") }),
    );
  });

  it("reports stale selected ids without rotating", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    saveBook(makeBook({ geminiKeyId: "ffffffffffffffff" }));
    const ctx = makeContext("book:b1:rotate");

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBe("ffffffffffffffff");
    expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ show_alert: true, text: t("book.key.stale") }),
    );
  });

  it("shows eligible key count over the catalog total", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    expect(await getBookKeyButtonLabel()).toBe(t("book.button.keys", { available: 2, total: 2 }));
  });

  it("renders the key-switch button with the same available/total count as its label source", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    const label = await getBookKeyButtonLabel();
    const keyboard = await buildBookMenuKeyboard(makeBook());
    const keyButton = keyboard.inline_keyboard.flat().find((button) => button.callback_data === "book:b1:keys");

    expect(keyButton?.text).toBe(label);
    expect(keyButton?.text).toBe(t("book.button.keys", { available: 2, total: 2 }));
  });

  it("excludes cooling entries from the available count but includes them in total", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    await keyStore().recordCooldown(poolId, { cooldownUntil: new Date(Date.now() + 60_000).toISOString(), source: "retry-after" });

    expect(await getBookKeyButtonLabel()).toBe(t("book.button.keys", { available: 1, total: 2 }));
  });

  it("provides the automatic rotation label in every supported locale", () => {
    expect(t("book.button.keys", { available: 8, total: 9 }, "ru")).toContain("8 из 9");
    for (const locale of SUPPORTED_LOCALES) {
      expect(t("book.button.keys", { available: 8, total: 9 }, locale)).toMatch(/8.*9|9.*8/);
      expect(t("book.button.keys", { available: 8, total: 9 }, locale)).not.toMatch(/\{available\}|\{total\}/);
    }
  });

  it("refreshes the menu instead of selecting when the index is stale", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    saveBook(makeBook());
    const ctx = makeContext(keyCallbackData("b1", "ffffffffffffffff"));

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ show_alert: true }),
    );
  });

  it("reports a removed pool key as unavailable instead of selecting it", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    saveBook(makeBook({ geminiKeyId: "0000000000000000" }));
    const error = await resolveBookKeyLease("0000000000000000", keyStore(), NOW).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BookGeminiKeyUnavailableError);
  });

  it("selects by stable key id so a catalog change between render and press cannot pick another key", async () => {
    const keysDir = await writePoolDir();
    config.tts.geminiKeysDir = keysDir;
    const poolId = await keyIdFor(keysDir, PRIMARY, POOL_KEY, dir);
    saveBook(makeBook());
    const keyboard = await buildKeyChooserKeyboard(makeBook(), store, NOW);
    const poolButton = keyboard.inline_keyboard.flat().find((button) => button.text.includes("Key 1"));
    const callbackData = (poolButton as { callback_data: string }).callback_data;

    // A second pool key sorts before the first, shifting every index.
    await writeFile(path.join(keysDir, "0-new.json"), JSON.stringify({ gemini_api_key: OTHER_POOL_KEY }));
    await chmod(path.join(keysDir, "0-new.json"), 0o600);
    await handleBookCallback(makeContext(callbackData));

    expect(getBook("b1")?.geminiKeyId).toBe(poolId);
  });

  it("keeps every chooser callback under Telegram's 64-byte limit", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    const keyboard = await buildKeyChooserKeyboard(makeBook(), store, NOW);
    for (const button of keyboard.inline_keyboard.flat()) {
      expect(Buffer.byteLength((button as { callback_data: string }).callback_data, "utf8")).toBeLessThanOrEqual(64);
    }
  });

  it("answers with a localized alert, not raw error text, when the key directory is unusable", async () => {
    config.tts.geminiKeysDir = path.join(dir, "missing-dir");
    saveBook(makeBook());
    const ctx = makeContext(keyCallbackData("b1", "0123456789abcdef"));

    await expect(handleBookCallback(ctx)).resolves.toBe(true);

    expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ show_alert: true, text: t("book.key.unavailable") }),
    );
    expect(JSON.stringify(ctx.answerCallbackQuery.mock.calls)).not.toContain("ENOENT");
  });

  it("refuses a chooser callback from another user", async () => {
    saveBook(makeBook());
    const ctx = makeContext(keyCallbackData("b1", "ffffffffffffffff"), 999);

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: t("book.not_your_book"), show_alert: true }),
    );
  });

  it("refuses a chooser callback when from or from.id is missing or invalid", async () => {
    saveBook(makeBook());
    const ctx = {
      callbackQuery: { data: keyCallbackData("b1", "ffffffffffffffff"), message: { message_id: 10 } },
      from: undefined,
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
    } as unknown as Context;

    await handleBookCallback(ctx);

    expect(getBook("b1")?.geminiKeyId).toBeUndefined();
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith(
      expect.objectContaining({ text: t("book.not_your_book"), show_alert: true }),
    );
  });

  it("answers with a localized alert when an unexpected error happens during key selection", async () => {
    config.tts.geminiKeysDir = await writePoolDir();
    saveBook(makeBook());
    const poolId = await keyIdFor(config.tts.geminiKeysDir, PRIMARY, POOL_KEY, dir);
    const ctx = makeContext(keyCallbackData("b1", poolId));
    // Simulate unexpected error during key selection (e.g. state persistence failure)
    const originalSave = await import("../../src/book/progress.js");
    const saveSpy = vi.spyOn(originalSave, "saveBook").mockImplementationOnce(() => {
      throw new Error("unexpected state failure");
    });

    try {
      await expect(handleBookCallback(ctx)).resolves.toBe(true);

      expect(ctx.answerCallbackQuery).toHaveBeenLastCalledWith(
        expect.objectContaining({ show_alert: true, text: t("book.key.unavailable") }),
      );
    } finally {
      saveSpy.mockRestore();
    }
  });

  function makeContext(data: string, fromId = 42) {
    return {
      callbackQuery: { data, message: { message_id: 10 } },
      from: { id: fromId },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      api: { editMessageText: vi.fn().mockResolvedValue(true) },
    } as unknown as Context;
  }

  async function writePoolDir(): Promise<string> {
    const keysDir = path.join(dir, "pool");
    await mkdir(keysDir, { recursive: true, mode: 0o700 });
    const file = path.join(keysDir, "key.json");
    await writeFile(file, JSON.stringify({ gemini_api_key: POOL_KEY }));
    await chmod(file, 0o600);
    return keysDir;
  }
});
