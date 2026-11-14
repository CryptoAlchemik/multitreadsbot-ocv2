export interface TelegramAudioRecord {
  readonly chapterIndex: number;
  readonly messageId: number;
  readonly fileId: string;
}

export function validateTelegramAudioRecords(
  records: readonly TelegramAudioRecord[] | undefined,
  states: Readonly<Record<number, { readonly complete: boolean; readonly messageId?: number; readonly fileId?: string }>> | undefined,
  chapterCount: number,
): readonly TelegramAudioRecord[] | null {
  if (!records || records.length !== chapterCount) return null;
  for (const [index, record] of records.entries()) {
    if (record.chapterIndex !== index || !record.fileId || !Number.isSafeInteger(record.messageId)) return null;
    const state = states?.[index];
    if (state && (!state.complete || state.fileId !== record.fileId || state.messageId !== record.messageId)) return null;
    if (states && !state) return null;
  }
  return records;
}
