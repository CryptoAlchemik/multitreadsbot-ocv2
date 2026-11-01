import type { DevopsStatusResult, WatchdogCheckResult, WatchdogEvent } from "./types.js";
import { t } from "../i18n/index.js";

const MAX_CARD_LENGTH = 4000;
const WATCHDOG_INTERVAL_MINUTES = 2;
const ACTION_MARKERS: Readonly<Record<string, string>> = {
  restart: "🔄",
  restart_failed: "❌",
  restart_skipped: "⏭",
  restart_blocked: "⛔",
};

/** Escape HTML special chars for Telegram HTML parse mode. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Renders one watchdog finding as a Telegram-safe HTML bullet line. */
export function renderWatchdogFinding(event: WatchdogEvent): string {
  const consecutive =
    event.consecutive === undefined
      ? ""
      : t("devops.finding.consecutive", {
          count: event.consecutive,
          minutes: event.consecutive * WATCHDOG_INTERVAL_MINUTES,
        });
  return t("devops.finding", {
    action: `${ACTION_MARKERS[event.action] ? `${ACTION_MARKERS[event.action]} ` : ""}${esc(event.action)}`,
    kind: esc(event.kind),
    pid: event.pid,
    reasons: esc(event.reasons.join(", ") || "-"),
    consecutive,
  });
}

/**
 * Renders a Telegram-safe HTML status card for the DevOps pinned message.
 * Truncates to MAX_CARD_LENGTH to stay within Telegram limits.
 */
export function renderStatusCard(
  status: DevopsStatusResult,
  lastCheck?: WatchdogCheckResult,
): string {
  const configIcon = status.watchdogConfigPresent ? "✅" : "❌";

  const lines: string[] = [
    t("devops.card.title"),
    "",
    t("devops.card.projects", { projects: status.projects }),
    t("devops.card.tasks", { tasks: status.tasks, blocked: status.blocked }),
    t("devops.card.watchdog_config", { icon: configIcon }),
    t("devops.card.systemd_units", { units: esc(status.systemdUnits ?? "—") }),
  ];
  if (status.activeTasks !== undefined) {
    lines.push(
      t("devops.card.github", {
        active: status.activeTasks,
        tracked: status.trackedIssues ?? 0,
        lastSync: esc(status.lastSync ?? "—"),
      }),
    );
  }
  if (status.boardsUrl) {
    lines.push(t("devops.card.boards", { url: esc(status.boardsUrl) }));
  }

  if (lastCheck) {
    const checkIcon = lastCheck.healthy ? "✅" : "⚠️";
    lines.push("", t("devops.card.last_check", { icon: checkIcon }));
    lines.push(
      t("devops.card.checked_at", { time: esc(new Date(lastCheck.timestamp).toUTCString()) }),
    );
    lines.push(
      t("devops.card.processes", { checked: lastCheck.checked, targets: lastCheck.targets }),
    );
    if (lastCheck.events.length > 0) {
      lines.push("", t("devops.card.findings"));
      for (const event of lastCheck.events) {
        lines.push(renderWatchdogFinding(event));
      }
    }
  }

  let card = lines.join("\n");
  if (card.length > MAX_CARD_LENGTH) {
    card = card.slice(0, MAX_CARD_LENGTH - 3) + "...";
  }
  return card;
}
