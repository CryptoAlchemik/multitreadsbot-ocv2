export const BOT_COMMAND = {
  START: "start",
  ASK: "ask",
  TRANS: "trans",
  HELP: "help",
  STATUS: "status",
  NEW: "new",
  END: "end",
  ABORT: "abort",
  SESSIONS: "sessions",
  ACTIVE_SESSIONS: "activ_ses",
  LAST: "last",
  LAST_USER: "last_u",
  TTS: "tts",
  TOOLVIEW: "toolview",
  PROJECTS: "projects",
  WORKTREE: "worktree",
  OPEN: "open",
  TASK: "task",
  TASKLIST: "tasklist",
  RENAME: "rename",
  GOAL: "goal",
  COMMANDS: "commands",
  SKILLS: "skills",
  LS: "ls",
  MCPS: "mcps",
  SERVERS: "servers",
  SERVER: "server",
  SERVER_DELETE: "server_del",
  OPENCODE_START: "start_oc",
  OPENCODE_STOP: "stop_oc",
  OPENCODE_RESTART: "restart_oc",
  SERVICE: "service",
  REMOTE_SE: "remote_se",
  DEVOPS: "devops",
  DEVOPS_GUIDE: "devops_guide",
  DEVOPS_STATUS: "devops_status",
  DEVOPS_CHECK: "devops_check",
  DEVOPS_DISCOVER: "devops_discover",
  DEVOPS_TASKS: "devops_tasks",
  DEVOPS_SYNC: "devops_sync",
  DEVOPS_REPORT: "devops_report",
  QUOTAS: "quotas",
  ORCHESTRATOR: "orchestrator",
  SUBAGENTS: "subagents",
  WHISPER: "whisper",
  WHISPER_BOOK: "whisper_book",
  ALL_WHISPER_BOOK: "allwhisper_book",
  WHISPER_MODEL: "whisper_model",
  KIT_STATUS: "kit_status",
  KIT_QUALITY: "kit_quality",
} as const;

export type BotCommandName = (typeof BOT_COMMAND)[keyof typeof BOT_COMMAND];

/**
 * Every OpenCode `kit/*` command is reachable from Telegram only through the owner-checked
 * `/kit_*` handlers, never through the generic `/commands` menu, callbacks or argument text.
 * One prefix rule covers the menu, stale callbacks and future kit commands.
 */
export function isKitOpenCodeCommand(commandName: string): boolean {
  const normalized = commandName.trim().replace(/^\/+/, "").toLowerCase();
  return normalized === "kit" || /^kit[/\s]/.test(normalized);
}

export const BOT_COMMAND_ALIASES: readonly BotCommandName[] = [BOT_COMMAND.SERVER];

// Admin and infrastructure commands that are never offered to remote group users.
export const REMOTE_EXCLUDED_COMMANDS: readonly BotCommandName[] = [
  BOT_COMMAND.ASK,
  BOT_COMMAND.TRANS,
  BOT_COMMAND.SERVERS,
  BOT_COMMAND.SERVER,
  BOT_COMMAND.SERVER_DELETE,
  BOT_COMMAND.OPENCODE_START,
  BOT_COMMAND.OPENCODE_STOP,
  BOT_COMMAND.OPENCODE_RESTART,
  BOT_COMMAND.SERVICE,
  BOT_COMMAND.REMOTE_SE,
  BOT_COMMAND.DEVOPS,
  BOT_COMMAND.DEVOPS_GUIDE,
  BOT_COMMAND.DEVOPS_STATUS,
  BOT_COMMAND.DEVOPS_CHECK,
  BOT_COMMAND.DEVOPS_DISCOVER,
  BOT_COMMAND.DEVOPS_TASKS,
  BOT_COMMAND.DEVOPS_SYNC,
  BOT_COMMAND.DEVOPS_REPORT,
  BOT_COMMAND.QUOTAS,
  BOT_COMMAND.ORCHESTRATOR,
  BOT_COMMAND.WHISPER,
  BOT_COMMAND.WHISPER_BOOK,
  BOT_COMMAND.ALL_WHISPER_BOOK,
  BOT_COMMAND.WHISPER_MODEL,
  BOT_COMMAND.KIT_STATUS,
  BOT_COMMAND.KIT_QUALITY,
];

export const DM_ALLOWED_COMMANDS: readonly BotCommandName[] = [
  BOT_COMMAND.START,
  BOT_COMMAND.HELP,
  BOT_COMMAND.STATUS,
  BOT_COMMAND.OPENCODE_START,
  BOT_COMMAND.OPENCODE_STOP,
  BOT_COMMAND.OPENCODE_RESTART,
  BOT_COMMAND.SERVICE,
];
