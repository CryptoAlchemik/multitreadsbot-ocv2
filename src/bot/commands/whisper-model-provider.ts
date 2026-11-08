import { config } from "../../config.js";
import { loadCatalogForConfig, keyStore } from "../../book/key-gate.js";
import { t } from "../../i18n/index.js";
import { formatCooldownAvailability } from "../../book/key-cooldown-time.js";
import type { SttSettings } from "../../stt/model.js";

/**
 * Returns the Google status line (ready / no key / cooled until) or an empty string for
 * the local provider. Key values and key IDs are never included.
 */
export async function buildProviderStatusLine(settings: SttSettings): Promise<string> {
  if (settings.provider !== "google") {
    return "";
  }
  const catalog = await loadCatalogForConfig();
  const candidates = config.stt.googleApiKey
    ? [{ id: "stt-env-key" }]
    : catalog.entries.filter((entry) => entry.sttModels.includes(settings.google.model));
  if (candidates.length === 0) {
    return t("stt.google.status_no_key");
  }

  const store = keyStore();
  const now = Date.now();
  let earliest: string | undefined;
  for (const candidate of candidates) {
    const availability = await store.getAvailability(candidate.id, now);
    if (availability.available) {
      return t("stt.google.status_ready");
    }
    const until = availability.record?.cooldownUntil;
    if (until && (earliest === undefined || until < earliest)) {
      earliest = until;
    }
  }
  return earliest
    ? t("stt.google.status_cooled", {
        until: formatCooldownAvailability(earliest, config.timezone),
      })
    : t("stt.google.status_no_key");
}
