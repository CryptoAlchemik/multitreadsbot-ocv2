#!/usr/bin/env node
// Journals existing topic bindings into topic-ledger.jsonl as `migrated` events.
// Dry-run by default. With --apply it appends; it never restores or changes a binding.
//
// Usage:
//   node scripts/seed-topic-ledger.mjs --dir <configDir>            # dry-run, prints the plan
//   node scripts/seed-topic-ledger.mjs --dir <configDir> --apply    # writes the ledger
// <configDir> holds settings.json and its settings.json.bak-* backups.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LEDGER_NAME = "topic-ledger.jsonl";
const LEDGER_VERSION = 1;
const DEFAULT_DIR = process.env.OPENCODE_TELEGRAM_HOME || "/root/.config/multitreadsbot-ocv2";

function print(line) {
  process.stdout.write(`${line}\n`);
}

function parseArgs(argv) {
  const options = { dir: DEFAULT_DIR, apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") {
      options.apply = true;
    } else if (arg === "--dir") {
      options.dir = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.dir) {
    throw new Error("--dir requires a path");
  }
  return options;
}

/** Settings files in order: current first, then backups by name. */
function listSettingsFiles(dir) {
  const names = fs.readdirSync(dir).filter((name) => name === "settings.json" || name.startsWith("settings.json.bak"));
  names.sort((a, b) => (a === "settings.json" ? -1 : b === "settings.json" ? 1 : a.localeCompare(b)));
  return names;
}

function collectBindings(dir, fileName) {
  const settings = JSON.parse(fs.readFileSync(path.join(dir, fileName), "utf8"));
  const found = [];
  for (const groupValue of Object.values(settings.groups ?? {})) {
    for (const topicValue of Object.values(groupValue?.topics ?? {})) {
      const binding = topicValue?.binding;
      if (binding && typeof binding.chatId === "number" && typeof binding.threadId === "number" && binding.sessionId) {
        found.push(binding);
      }
    }
  }
  return found;
}

/** Each topic is taken from the first file that has it, so the current settings win over backups. */
function planEntries(dir, fileNames) {
  const seen = new Set();
  const plan = [];
  for (const fileName of fileNames) {
    for (const binding of collectBindings(dir, fileName)) {
      const key = `${binding.chatId}:${binding.threadId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      // Only the live settings.json yields a restorable `migrated`. Backups yield `historical`,
      // which reconcile never restores (a stale backup must not bring a topic back).
      plan.push({
        v: LEDGER_VERSION,
        ts: Date.now(),
        event: fileName === "settings.json" ? "migrated" : "historical",
        chatId: binding.chatId,
        threadId: binding.threadId,
        serverId: binding.serverId ?? "default",
        sessionId: binding.sessionId,
        projectId: binding.projectId,
        projectWorktree: binding.projectWorktree,
        source: fileName,
      });
    }
  }
  return plan;
}

function appendEntries(filePath, entries) {
  const handle = fs.openSync(filePath, "a");
  try {
    fs.writeSync(handle, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const ledgerPath = path.join(options.dir, LEDGER_NAME);
  const fileNames = listSettingsFiles(options.dir);
  const plan = planEntries(options.dir, fileNames);

  if (!options.apply) {
    print(`dry-run: ${plan.length} migrated event(s) would be written to ${ledgerPath}`);
    for (const entry of plan) {
      print(`  ${entry.chatId}:${entry.threadId} session=${entry.sessionId} source=${entry.source}`);
    }
    print("Re-run with --apply to write.");
    return;
  }

  if (fs.existsSync(ledgerPath) && fs.statSync(ledgerPath).size > 0) {
    throw new Error(`Ledger already exists and is not empty: ${ledgerPath}. Refusing to seed over it.`);
  }
  appendEntries(ledgerPath, plan);
  const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
  print(`applied: ${plan.length} migrated event(s) written to ${ledgerPath} (bot ${pkg.version})`);
}

main();
