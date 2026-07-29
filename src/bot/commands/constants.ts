export const BOT_COMMAND = {
  START: "start",
  HELP: "help",
  STATUS: "status",
  NEW: "new",
  END: "end",
  ABORT: "abort",
  SESSIONS: "sessions",
  LAST: "last",
  TTS: "tts",
  PROJECTS: "projects",
  WORKTREE: "worktree",
  OPEN: "open",
  TASK: "task",
  TASKLIST: "tasklist",
  RENAME: "rename",
  COMMANDS: "commands",
  SKILLS: "skills",
  LS: "ls",
  MCPS: "mcps",
  SERVERS: "servers",
  OPENCODE_START: "opencode_start",
  OPENCODE_STOP: "opencode_stop",
  OPENCODE_RESTART: "opencode_restart",
  SERVICE: "service",
  REMOTE_SE: "remote_se",
} as const;

export type BotCommandName = (typeof BOT_COMMAND)[keyof typeof BOT_COMMAND];

export const DM_ALLOWED_COMMANDS: readonly BotCommandName[] = [
  BOT_COMMAND.START,
  BOT_COMMAND.HELP,
  BOT_COMMAND.STATUS,
  BOT_COMMAND.OPENCODE_START,
  BOT_COMMAND.OPENCODE_STOP,
  BOT_COMMAND.OPENCODE_RESTART,
  BOT_COMMAND.SERVICE,
];
