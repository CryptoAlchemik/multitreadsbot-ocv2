import { describe, expect, it } from "vitest";
import { validateTelegramAudioRecords } from "../../src/book/telegram-audio-records.js";

describe("validateTelegramAudioRecords", () => {
  it("accepts exactly one delivered audio record per chapter in order", () => {
    const records = [
      { chapterIndex: 0, messageId: 101, fileId: "file-a" },
      { chapterIndex: 1, messageId: 102, fileId: "file-b" },
    ];

    expect(validateTelegramAudioRecords(records, undefined, 2)).toEqual(records);
  });

  it("rejects missing, duplicate, and out-of-order records", () => {
    expect(validateTelegramAudioRecords([{ chapterIndex: 0, messageId: 1, fileId: "a" }], undefined, 2)).toBeNull();
    expect(validateTelegramAudioRecords([
      { chapterIndex: 0, messageId: 1, fileId: "a" },
      { chapterIndex: 0, messageId: 2, fileId: "b" },
    ], undefined, 2)).toBeNull();
    expect(validateTelegramAudioRecords([
      { chapterIndex: 1, messageId: 1, fileId: "a" },
      { chapterIndex: 0, messageId: 2, fileId: "b" },
    ], undefined, 2)).toBeNull();
  });

  it("does not accept an intermediate subpart as a complete chapter source", () => {
    expect(validateTelegramAudioRecords(undefined, undefined, 1)).toBeNull();
  });
});
