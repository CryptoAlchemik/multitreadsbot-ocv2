import type { DevopsStatusResult, WatchdogCheckResult } from "./types.js";

const MAX_CARD_LENGTH = 4000;

/** Escape HTML special chars for Telegram HTML parse mode. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
    "<b>🛠 DevOps &amp; System Health</b>",
    "",
    `Projects: <b>${status.projects}</b>`,
    `Tasks: <b>${status.tasks}</b> (blocked: ${status.blocked})`,
    `Watchdog config: ${configIcon}`,
    `Systemd units: ${esc(status.systemdUnits ?? "—")}`,
  ];

  if (lastCheck) {
    const checkIcon = lastCheck.healthy ? "✅" : "⚠️";
    lines.push("", `<b>Last watchdog check:</b> ${checkIcon}`);
    lines.push(`Checked at: ${esc(new Date(lastCheck.timestamp).toUTCString())}`);
    lines.push(`Processes: ${lastCheck.checked}, targets: ${lastCheck.targets}`);
    if (lastCheck.events.length > 0) {
      lines.push("", "<b>Findings:</b>");
      for (const event of lastCheck.events) {
        lines.push(
          `• ${esc(event.action)}: <code>${esc(event.kind)}</code> pid ${event.pid} (${esc(event.reasons.join(", ") || "-")})`,
        );
      }
    }
  }

  let card = lines.join("\n");
  if (card.length > MAX_CARD_LENGTH) {
    card = card.slice(0, MAX_CARD_LENGTH - 3) + "...";
  }
  return card;
}
