export interface TelegramAudioRecord {
  readonly chapterIndex: number;
  readonly messageId: number;
  readonly fileId: string;
}

export function validateTelegramAudioRecords(
  records: readonly TelegramAudioRecord[] | undefined,
  chapterCount: number,
): readonly TelegramAudioRecord[] | null {
  if (!records || records.length !== chapterCount) return null;
  for (const [index, record] of records.entries()) {
    if (record.chapterIndex !== index || !record.fileId || !Number.isSafeInteger(record.messageId)) return null;
  }
  return records;
}
