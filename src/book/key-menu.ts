import { InlineKeyboard } from "grammy";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { BOOK_CALLBACK_PREFIX, type BookState } from "./types.js";
import type { KeyCooldownRecord, KeyCooldownStore } from "./key-cooldown-store.js";
import { formatCooldownAvailability } from "./key-cooldown-time.js";
import { loadCatalogForConfig } from "./key-gate.js";
import type { GeminiKeyEntry } from "./key-pool.js";

export const KEY_CHOOSER_ACTION = "k";

/** Callback payload for one key row; carries the stable opaque key ID, never the key value. */
export function keyCallbackData(bookId: string, keyId: string): string {
  return `${BOOK_CALLBACK_PREFIX}${bookId}:${KEY_CHOOSER_ACTION}:${keyId}`;
}

/** Localized row label: key name, selection mark, and exact or ESTIMATED availability. */
export function formatKeyLabel(
  name: string,
  selected: boolean,
  cooling: KeyCooldownRecord | undefined,
): string {
  const label = selected ? `✅ ${name}` : name;
  if (!cooling) return label;
  const until = formatCooldownAvailability(cooling.cooldownUntil, config.timezone);
  const key = cooling.source === "estimated" ? "book.key.cooling_estimated" : "book.key.cooling_exact";
  return t(key, { label, until });
}

export function keyDisplayName(entry: GeminiKeyEntry, poolNumber: number): string {
  return entry.isPrimary ? t("book.key.primary_label") : t("book.key.pool_label", { number: poolNumber });
}

export async function buildKeyChooserKeyboard(
  book: BookState,
  store: KeyCooldownStore,
  now: number,
): Promise<InlineKeyboard> {
  const catalog = await loadCatalogForConfig();
  const selectedId = book.geminiKeyId ?? catalog.entries.find((entry) => entry.isPrimary)?.id;
  const keyboard = new InlineKeyboard();
  let poolNumber = 0;
  for (const entry of catalog.entries) {
    if (!entry.isPrimary) poolNumber += 1;
    const availability = await store.getAvailability(entry.id, now);
    const cooling =
      !availability.available && availability.record ? availability.record : undefined;
    const name = keyDisplayName(entry, poolNumber);
    keyboard.text(formatKeyLabel(name, entry.id === selectedId, cooling), keyCallbackData(book.id, entry.id)).row();
  }
  keyboard.text(t("book.button.back"), `${BOOK_CALLBACK_PREFIX}${book.id}:back`);
  return keyboard;
}

export async function formatKeyRotationLabel(store: KeyCooldownStore, now: number): Promise<string> {
  const catalog = await loadCatalogForConfig();
  const statuses = await Promise.all(catalog.entries.map((entry) => store.getAvailability(entry.id, now)));
  return t("book.button.keys", {
    available: statuses.filter((status) => status.available).length,
    total: catalog.entries.length,
  });
}
