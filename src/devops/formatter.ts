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
  const watchdogIcon = status.watchdogActive ? "✅" : "❌";
  const ts = status.lastReportTimestamp
    ? new Date(status.lastReportTimestamp).toUTCString()
    : "—";

  const lines: string[] = [
    "<b>🛠 DevOps &amp; System Health</b>",
    "",
    `Watchdog: ${watchdogIcon} ${status.watchdogActive ? "active" : "inactive"}`,
    `Tracked repos: <b>${status.trackedRepositoriesCount}</b>`,
    `Last report: ${esc(ts)}`,
  ];

  if (lastCheck) {
    const checkIcon = lastCheck.healthy ? "✅" : "⚠️";
    lines.push("", `<b>Last watchdog check:</b> ${checkIcon}`);
    lines.push(`Checked at: ${esc(new Date(lastCheck.timestamp).toUTCString())}`);
    if (lastCheck.hungProcesses.length > 0) {
      lines.push("", "<b>Hung processes:</b>");
      for (const p of lastCheck.hungProcesses) {
        const reason = p.hungReason ? ` — ${esc(p.hungReason)}` : "";
        lines.push(
          `• PID ${p.pid} <code>${esc(p.comm)}</code> (RSS: ${p.rssMb}MB, CPU: ${p.cpuPercent}%)${reason}`,
        );
      }
    }
    if (lastCheck.stalledPrompts.length > 0) {
      lines.push("", "<b>Stalled prompts:</b>");
      for (const prompt of lastCheck.stalledPrompts) {
        lines.push(`• ${esc(prompt)}`);
      }
    }
  }

  let card = lines.join("\n");
  if (card.length > MAX_CARD_LENGTH) {
    card = card.slice(0, MAX_CARD_LENGTH - 3) + "...";
  }
  return card;
}
