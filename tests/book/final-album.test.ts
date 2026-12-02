import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { buildAlbumBatches, validateAlbumChapters } from "../../src/book/final-album.js";

const validOgg = readFileSync(new URL("../fixtures/audiobook-validation.ogg", import.meta.url));

// Real Ogg validation spawns ffmpeg, which CI runners do not provide; only the committed fixture passes.
vi.mock("../../src/book/chapter-audio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/book/chapter-audio.js")>();
  return { ...actual, isValidOggAudio: vi.fn(async (ogg: Buffer) => ogg.equals(validOgg)) };
});

const chapters = (count: number) => Array.from({ length: count }, (_, index) => ({
  index,
  status: "done" as const,
  ogg: validOgg,
}));

describe("whole-book album validation", () => {
  it("accepts only complete, ordered chapter audio", async () => {
    expect((await validateAlbumChapters(chapters(2), 2)).map(({ index }) => index)).toEqual([0, 1]);
  });

  it.each([
    ["missing chapters", []],
    ["duplicate indices", [{ ...chapters(1)[0] }, { ...chapters(1)[0] }]],
    ["non-done chapters", [{ ...chapters(1)[0], status: "pending" as const }]],
    ["skipped chapters", [{ ...chapters(1)[0], status: "skipped" as const }]],
    ["missing OGG", [{ ...chapters(1)[0], ogg: Buffer.alloc(0) }]],
    ["invalid OGG", [{ ...chapters(1)[0], ogg: Buffer.from("WAV!") }]],
  ])("rejects %s", async (_, input) => {
    await expect(validateAlbumChapters(input, 1)).rejects.toThrow();
  });

  it("rejects a truncated OGG payload", async () => {
    const [chapter] = chapters(1);
    if (!chapter) throw new Error("test chapter missing");
    await expect(validateAlbumChapters([{
      ...chapter,
      ogg: validOgg.subarray(0, Math.floor(validOgg.length / 2)),
    }], 1)).rejects.toThrow();
  });
});

describe("whole-book album batches", () => {
  it.each([1, 2, 10, 11, 20, 21])("splits %i chapters into Telegram-valid batches", (count) => {
    const batches = buildAlbumBatches(chapters(count));
    expect(batches.flat().map(({ index }) => index)).toEqual(Array.from({ length: count }, (_, i) => i));
    expect(batches.every((batch) => batch.length <= 10)).toBe(true);
    expect(batches.every((batch) => batch.length !== 1 || count === 1)).toBe(true);
  });

  it("preserves chapter order while avoiding a one-item trailing media group", () => {
    const batches = buildAlbumBatches(chapters(11));
    expect(batches.map((batch) => batch.map(({ index }) => index))).toEqual([
      Array.from({ length: 9 }, (_, index) => index),
      [9, 10],
    ]);
  });
});
