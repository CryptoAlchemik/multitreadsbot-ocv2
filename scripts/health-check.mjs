// Dependency-aware health check: process alive (optional pidfile) + Telegram API reachable with the bot token.
// Exit 0 = healthy, 1 = unhealthy. Reads TELEGRAM_BOT_TOKEN from the environment; never prints it.
import { readFileSync } from "node:fs";

const fail = (reason) => {
  console.error(`UNHEALTHY: ${reason}`);
  process.exit(1);
};

const pidfile = process.env.HEALTH_PIDFILE;
if (pidfile) {
  let pid;
  try {
    pid = Number.parseInt(readFileSync(pidfile, "utf8").trim(), 10);
    process.kill(pid, 0);
  } catch {
    fail(`process from ${pidfile} is not running`);
  }
}

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) fail("TELEGRAM_BOT_TOKEN is not set");

try {
  const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
  const body = await res.json();
  if (!body.ok) fail(`Telegram getMe rejected (HTTP ${res.status})`);
  console.log(`HEALTHY: telegram ok, bot @${body.result.username}`);
} catch (err) {
  fail(`Telegram API unreachable: ${err instanceof Error ? err.message : "unknown error"}`);
}
