import type { I18nKey } from "../../i18n/en.js";
import { t } from "../../i18n/index.js";
import { BOT_COMMAND, DM_ALLOWED_COMMANDS, REMOTE_EXCLUDED_COMMANDS } from "./constants.js";

/**
 * Centralized bot commands definitions
 * Used for both Telegram API setMyCommands and command handler registration
 */

export interface BotCommandDefinition {
  command: string;
  description: string;
}

interface BotCommandI18nDefinition {
  command: string;
  descriptionKey: I18nKey;
}

/**
 * List of all bot commands
 * Update this array when adding new commands
 */
export const COMMAND_DEFINITIONS: BotCommandI18nDefinition[] = [
  { command: BOT_COMMAND.STATUS, descriptionKey: "cmd.description.status" },
  { command: BOT_COMMAND.NEW, descriptionKey: "cmd.description.new" },
  { command: BOT_COMMAND.END, descriptionKey: "cmd.description.end" },
  { command: BOT_COMMAND.ABORT, descriptionKey: "cmd.description.abort" },
  { command: BOT_COMMAND.ACTIVE_SESSIONS, descriptionKey: "cmd.description.active_sessions" },
  { command: BOT_COMMAND.SESSIONS, descriptionKey: "cmd.description.sessions" },
  { command: BOT_COMMAND.LAST, descriptionKey: "cmd.description.last" },
  { command: BOT_COMMAND.LAST_USER, descriptionKey: "cmd.description.last_u" },
  { command: BOT_COMMAND.TTS, descriptionKey: "cmd.description.tts" },
  { command: BOT_COMMAND.TOOLVIEW, descriptionKey: "cmd.description.toolview" },
  { command: BOT_COMMAND.PROJECTS, descriptionKey: "cmd.description.projects" },
  { command: BOT_COMMAND.WORKTREE, descriptionKey: "cmd.description.worktree" },
  { command: BOT_COMMAND.OPEN, descriptionKey: "cmd.description.open" },
  { command: BOT_COMMAND.TASK, descriptionKey: "cmd.description.task" },
  { command: BOT_COMMAND.TASKLIST, descriptionKey: "cmd.description.tasklist" },
  { command: BOT_COMMAND.RENAME, descriptionKey: "cmd.description.rename" },
  { command: BOT_COMMAND.GOAL, descriptionKey: "cmd.description.goal" },
  { command: BOT_COMMAND.COMMANDS, descriptionKey: "cmd.description.commands" },
  { command: BOT_COMMAND.SKILLS, descriptionKey: "cmd.description.skills" },
  { command: BOT_COMMAND.LS, descriptionKey: "cmd.description.ls" },
  { command: BOT_COMMAND.MCPS, descriptionKey: "cmd.description.mcps" },
  { command: BOT_COMMAND.SERVERS, descriptionKey: "cmd.description.servers" },
  { command: BOT_COMMAND.SERVER, descriptionKey: "cmd.description.server" },
  { command: BOT_COMMAND.SERVER_DELETE, descriptionKey: "cmd.description.server_delete" },
  { command: BOT_COMMAND.OPENCODE_START, descriptionKey: "cmd.description.opencode_start" },
  { command: BOT_COMMAND.OPENCODE_STOP, descriptionKey: "cmd.description.opencode_stop" },
  { command: BOT_COMMAND.OPENCODE_RESTART, descriptionKey: "cmd.description.opencode_restart" },
  { command: BOT_COMMAND.SERVICE, descriptionKey: "cmd.description.service" },
  { command: BOT_COMMAND.REMOTE_SE, descriptionKey: "cmd.description.remote_se" },
  { command: BOT_COMMAND.DEVOPS, descriptionKey: "cmd.description.devops" },
  { command: BOT_COMMAND.DEVOPS_GUIDE, descriptionKey: "cmd.description.devops_guide" },
  { command: BOT_COMMAND.DEVOPS_STATUS, descriptionKey: "cmd.description.devops_status" },
  { command: BOT_COMMAND.DEVOPS_CHECK, descriptionKey: "cmd.description.devops_check" },
  { command: BOT_COMMAND.DEVOPS_DISCOVER, descriptionKey: "cmd.description.devops_discover" },
  { command: BOT_COMMAND.DEVOPS_TASKS, descriptionKey: "cmd.description.devops_tasks" },
  { command: BOT_COMMAND.DEVOPS_SYNC, descriptionKey: "cmd.description.devops_sync" },
  { command: BOT_COMMAND.DEVOPS_REPORT, descriptionKey: "cmd.description.devops_report" },
  { command: BOT_COMMAND.QUOTAS, descriptionKey: "cmd.description.quotas" },
  { command: BOT_COMMAND.WHISPER, descriptionKey: "cmd.description.whisper" },
  { command: BOT_COMMAND.WHISPER_BOOK, descriptionKey: "cmd.description.whisper_book" },
  { command: BOT_COMMAND.ALL_WHISPER_BOOK, descriptionKey: "cmd.description.allwhisper_book" },
  { command: BOT_COMMAND.WHISPER_MODEL, descriptionKey: "cmd.description.whisper_model" },
  { command: BOT_COMMAND.KIT_STATUS, descriptionKey: "cmd.description.kit_status" },
  { command: BOT_COMMAND.KIT_QUALITY, descriptionKey: "cmd.description.kit_quality" },
  { command: BOT_COMMAND.ORCHESTRATOR, descriptionKey: "cmd.description.orchestrator" },
  { command: BOT_COMMAND.SUBAGENTS, descriptionKey: "cmd.description.subagents" },
  { command: BOT_COMMAND.ASK, descriptionKey: "cmd.description.ask" },
  { command: BOT_COMMAND.TRANS, descriptionKey: "cmd.description.trans" },
  { command: BOT_COMMAND.HELP, descriptionKey: "cmd.description.help" },
];

export function getLocalizedBotCommands(): BotCommandDefinition[] {
  return COMMAND_DEFINITIONS.map(({ command, descriptionKey }) => ({
    command,
    description: t(descriptionKey),
  }));
}

export function getLocalizedDmBotCommands(): BotCommandDefinition[] {
  const allowedCommands = new Set<string>(DM_ALLOWED_COMMANDS);
  const commands = getLocalizedBotCommands().filter((command) =>
    allowedCommands.has(command.command),
  );

  return [
    {
      command: BOT_COMMAND.START,
      description: t("help.dm.command_start"),
    },
    ...commands,
  ];
}

export const BOT_COMMANDS: BotCommandDefinition[] = getLocalizedBotCommands();

/** Command names (without slash) that can be granted to remote group users. */
export function getRemoteSelectableCommandNames(): string[] {
  const excluded = new Set<string>(REMOTE_EXCLUDED_COMMANDS);
  return COMMAND_DEFINITIONS.map((item) => item.command).filter(
    (command) => !excluded.has(command),
  );
}
