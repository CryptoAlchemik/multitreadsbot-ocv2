import { t } from "../i18n/index.js";
import type { QuotaNoticePending } from "../settings/manager.js";

/** Localized General text for a protection start or restore. Placeholders come from i18n keys. */
export function renderProtectionNotice(pending: QuotaNoticePending): string {
  if (pending.kind === "protection-restored") {
    return t("quotas.general.protection_restored", { percent: pending.percent ?? "" });
  }
  if (pending.reason === "unknown" || pending.percent === undefined) {
    return t("quotas.general.protection_unknown");
  }
  return t("quotas.general.protection_started", {
    percent: pending.percent,
    reset: pending.resetAt !== undefined ? new Date(pending.resetAt).toISOString() : "-",
  });
}

/** Localized General text for a profile change. */
export function renderProfileNotice(pending: { from: string; to: string }): string {
  return t("quotas.general.profile_changed", { from: pending.from, to: pending.to });
}
