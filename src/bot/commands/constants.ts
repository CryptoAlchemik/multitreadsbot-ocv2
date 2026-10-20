export const BOT_COMMAND = {
  START: "start",
  HELP: "help",
  STATUS: "status",
  NEW: "new",
  END: "end",
  ABORT: "abort",
  SESSIONS: "sessions",
  LAST: "last",
  LAST_USER: "last_u",
  TTS: "tts",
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
  DEVOPS_CHECK: "devops_check",
  DEVOPS_SYNC: "devops_sync",
  DEVOPS_REPORT: "devops_report",
} as const;

export type BotCommandName = (typeof BOT_COMMAND)[keyof typeof BOT_COMMAND];

export const BOT_COMMAND_ALIASES: readonly BotCommandName[] = [BOT_COMMAND.SERVER];

export const DM_ALLOWED_COMMANDS: readonly BotCommandName[] = [
  BOT_COMMAND.START,
  BOT_COMMAND.HELP,
  BOT_COMMAND.STATUS,
  BOT_COMMAND.OPENCODE_START,
  BOT_COMMAND.OPENCODE_STOP,
  BOT_COMMAND.OPENCODE_RESTART,
  BOT_COMMAND.SERVICE,
];
