import { promises as fs } from "node:fs";

export async function getAvailableRestoreComponents(): Promise<string[]> {
  try {
    const content = await fs.readFile(
      "/var/opt/opencode-stack-backup/scripts/select-restore.sh",
      "utf-8"
    );
    const match = content.match(/components=\(([^)]+)\)/);
    if (match && match[1]) {
      return match[1].split(/\s+/).filter(Boolean);
    }
  } catch {
    // ignore
  }
  // Fallback list
  return [
    "opencode-stack-backup",
    "opencode-config",
    "user-skills",
    "claude-compat",
    "mcp-camofox-browser",
    "mcp-facebook",
    "stack-scripts",
    "rclone-config-template",
    "matrix-synapse",
    "expatbay-web",
    "cli-proxy-api",
    "agent-reach",
    "tg-bot-cliproxy",
    "mcp-telegram-stack",
    "opencode-telegram-group-topics-bot",
    "networx-stack",
    "cfactory-stack",
    "ponytail-mcp-stack",
    "server-ci-cd-stack",
    "claude-obsidian-stack",
    "opencode-upstream",
    "9router",
    "biohacker-bot",
    "hermes-agent",
    "biohacking-biz"
  ];
}

export async function generateRestoreSelection(selectedComponents: string[]): Promise<string> {
  const componentsRecord = Object.fromEntries(
    selectedComponents.map(c => [c, true])
  );
  // Default values for plugins and agentmemory
  const selection = {
    oldServer: { host: "164.215.97.195", scheme: "http" },
    cliProxy: { mode: "local", oldHost: "164.215.97.195", oldScheme: "http", oldPort: 8817 },
    components: componentsRecord,
    plugins: {
      "oh-my-openagent": { mode: "install" },
      "agentmemory-capture": { mode: "install" },
      "@zenobius/opencode-skillful": { mode: "install" },
      "@tarquinen/opencode-dcp": { mode: "install" },
      "@panpan2026/opencode-pty": { mode: "install" },
      "opencode-supermemory": { mode: "install" },
      "dynamic-model": { mode: "install" }
    },
    agentmemory: { mode: "install" }
  };
  return JSON.stringify(selection, null, 2);
}
