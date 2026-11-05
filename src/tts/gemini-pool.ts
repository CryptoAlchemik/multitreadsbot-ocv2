import { InlineKeyboard } from "grammy";
import { config } from "../config.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import {
  keyStore,
  loadCatalogForConfig,
} from "../book/key-gate.js";
import {
  KeyCooldownStoreError,
  type KeyCooldownRecord,
  type KeyCooldownStore,
} from "../book/key-cooldown-store.js";
import {
  parseGeminiCooldown,
  formatCooldownAvailability,
  type CooldownDecision,
  type CooldownSource,
} from "../book/key-cooldown-time.js";
import type { GeminiKeyEntry } from "../book/key-pool.js";
import { getGlobalTtsGeminiKeyId } from "../settings/manager.js";

export type TtsKeyResolution =
  | {
      ok: true;
      keyId: string;
      apiKey: string;
      isPrimary: boolean;
      label: string;
    }
  | {
      ok: false;
      reason: "selected_key_missing";
      keyId?: string;
    }
  | {
      ok: false;
      reason: "cooling";
      keyId: string;
      cooldownUntil: string;
      source: CooldownSource;
    }
  | {
      ok: false;
      reason: "catalog_unavailable";
    }
  | {
      ok: false;
      reason: "cooldown_store_unavailable";
    };

export interface TtsRateLimitOutcome {
  handled: boolean;
  durable?: boolean;
  decision?: CooldownDecision;
}

export const TTS_CALLBACK_PREFIX = "tts:";
export const TTS_ACTION_CHOOSE = "kc"; // key choose menu
export const TTS_ACTION_SET_KEY = "sk"; // set key selection
export const TTS_ACTION_RETRY = "rk"; // retry failed audio
export const TTS_ACTION_BACK = "bk"; // back to retry card

export async function resolveTtsKeyLease(now = Date.now()): Promise<TtsKeyResolution> {
  const store: KeyCooldownStore = keyStore();

  let catalog;
  try {
    catalog = await loadCatalogForConfig();
  } catch (error) {
    logger.warn("[TtsGeminiPool] Catalog is unavailable", error);
    return { ok: false, reason: "catalog_unavailable" };
  }

  const selectedKeyId = getGlobalTtsGeminiKeyId();
  let entry: GeminiKeyEntry | undefined;

  if (selectedKeyId === undefined) {
    entry = catalog.entries.find((candidate) => candidate.isPrimary);
    if (!entry) {
      logger.warn("[TtsGeminiPool] No primary Gemini key in catalog");
      return { ok: false, reason: "catalog_unavailable" };
    }
  } else {
    entry = catalog.entries.find((candidate) => candidate.id === selectedKeyId);
    if (!entry) {
      logger.warn("[TtsGeminiPool] Selected key ID is missing from catalog");
      return { ok: false, reason: "selected_key_missing", keyId: selectedKeyId };
    }
  }

  try {
    const availability = await store.getAvailability(entry.id, now);
    if (!availability.available && availability.record) {
      return {
        ok: false,
        reason: "cooling",
        keyId: entry.id,
        cooldownUntil: availability.record.cooldownUntil,
        source: availability.record.source,
      };
    }
  } catch (error) {
    if (error instanceof KeyCooldownStoreError) {
      logger.warn(`[TtsGeminiPool] Cooldown store error: ${error.reason}`);
      return { ok: false, reason: "cooldown_store_unavailable" };
    }
    throw error;
  }

  return {
    ok: true,
    keyId: entry.id,
    apiKey: entry.apiKey,
    isPrimary: entry.isPrimary,
    label: entry.label,
  };
}

export async function recordTtsRateLimit(
  keyId: string,
  error: unknown,
  receivedAt: Date,
): Promise<TtsRateLimitOutcome> {
  const decision = parseGeminiCooldown(error, receivedAt);
  if (!decision) {
    return { handled: false };
  }

  const store = keyStore();
  try {
    const result = await store.recordCooldown(keyId, {
      cooldownUntil: decision.cooldownUntil,
      source: decision.source,
    });
    return {
      handled: true,
      durable: result.durable,
      decision,
    };
  } catch (storeError) {
    logger.warn("[TtsGeminiPool] Failed to record cooldown in store", storeError);
    return {
      handled: true,
      durable: false,
      decision,
    };
  }
}

export function formatKeyRowLabel(
  label: string,
  selected: boolean,
  cooling: KeyCooldownRecord | undefined,
): string {
  const base = selected ? `✅ ${label}` : label;
  if (!cooling) {
    return base;
  }
  const until = formatCooldownAvailability(cooling.cooldownUntil, config.timezone);
  const key = cooling.source === "estimated" ? "book.key.cooling_estimated" : "book.key.cooling_exact";
  return t(key, { label: base, until });
}

export async function buildTtsKeyChooserKeyboard(
  token: string,
  currentSelectedId: string | undefined,
  now: number,
): Promise<InlineKeyboard> {
  const catalog = await loadCatalogForConfig();
  const store = keyStore();
  const keyboard = new InlineKeyboard();

  for (const entry of catalog.entries) {
    const availability = await store.getAvailability(entry.id, now);
    const cooling = !availability.available ? availability.record : undefined;
    const isSelected =
      currentSelectedId !== undefined
        ? entry.id === currentSelectedId
        : entry.isPrimary;

    const rowLabel = formatKeyRowLabel(entry.label, isSelected, cooling);
    // Payload fits under 64 bytes: tts:sk:<token>:<keyId>
    keyboard.text(rowLabel, `${TTS_CALLBACK_PREFIX}${TTS_ACTION_SET_KEY}:${token}:${entry.id}`).row();
  }

  keyboard.text(t("book.button.back"), `${TTS_CALLBACK_PREFIX}${TTS_ACTION_BACK}:${token}`);
  return keyboard;
}
