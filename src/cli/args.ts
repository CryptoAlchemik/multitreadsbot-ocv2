import type { RuntimeMode } from "../runtime/mode.js";
import { t } from "../i18n/index.js";
import type { RemoteBotMode } from "../server/onboarding/types.js";

export type CliCommand = "start" | "status" | "stop" | "config" | "server" | "book-album-backfill" | "book-album-resolve" | "book-mark-delivered";

export interface ParsedCliArgs {
  command: CliCommand;
  mode?: RuntimeMode;
  daemon: boolean;
  showHelp: boolean;
  error?: string;
  serverAction?: "add";
  serverIp?: string;
  serverKeyPath?: string;
  serverName?: string;
  serverId?: string;
  dryRun?: boolean;
  remoteBotMode?: RemoteBotMode;
  remoteBotTokenEnv?: string;
  useGit?: boolean;
  bookId?: string;
  live?: boolean;
  group?: number;
  clearRejectedGroup?: number;
  outcome?: "sent" | "not-sent";
  groups?: number[];
  confirm?: boolean;
}

const DAEMON_ONLY_START_ERROR = "Option --daemon is supported only for the start command";

const SUPPORTED_COMMANDS: readonly CliCommand[] = ["start", "status", "stop", "config", "server", "book-album-backfill", "book-album-resolve", "book-mark-delivered"];

function isCliCommand(value: string): value is CliCommand {
  return SUPPORTED_COMMANDS.includes(value as CliCommand);
}

function normalizeMode(value: string): RuntimeMode | null {
  if (value === "installed") {
    return "installed";
  }

  if (value === "sources") {
    return "sources";
  }

  return null;
}

function normalizeRemoteBotMode(value: string): RemoteBotMode | null {
  if (value === "disable" || value === "keep" || value === "new-token") {
    return value;
  }
  return null;
}

function parseServerAddArgs(args: string[]): ParsedCliArgs {
  const [, action, serverIp, ...rest] = args;
  const base: ParsedCliArgs = {
    command: "server",
    daemon: false,
    showHelp: false,
  };

  if (action !== "add" || !serverIp) {
    return {
      ...base,
      showHelp: true,
      error: "Usage: server add <ip> --key <path>",
    };
  }

  let serverKeyPath: string | undefined;
  let serverName: string | undefined;
  let serverId: string | undefined;
  let remoteBotMode: RemoteBotMode | undefined;
  let remoteBotTokenEnv: string | undefined;
  let dryRun = false;
  let useGit = false;
  let currentIndex = 0;

  while (currentIndex < rest.length) {
    const token = rest[currentIndex];

    if (token === "--dry-run") {
      dryRun = true;
      currentIndex += 1;
      continue;
    }

    if (token === "--use-git") {
      useGit = true;
      currentIndex += 1;
      continue;
    }

    if (token === "--key" || token === "--name" || token === "--id" || token === "--remote-bot-token-env") {
      const value = rest[currentIndex + 1];
      if (!value || value.startsWith("-")) {
        return {
          ...base,
          showHelp: true,
          error: `Option ${token} requires a value`,
        };
      }

      if (token === "--key") {
        serverKeyPath = value;
      } else if (token === "--name") {
        serverName = value;
      } else if (token === "--id") {
        serverId = value;
      } else {
        remoteBotTokenEnv = value;
      }
      currentIndex += 2;
      continue;
    }

    if (token === "--remote-bot") {
      const value = rest[currentIndex + 1];
      if (!value || value.startsWith("-")) {
        return {
          ...base,
          showHelp: true,
          error: "Option --remote-bot requires a value",
        };
      }

      const parsedMode = normalizeRemoteBotMode(value);
      if (!parsedMode) {
        return {
          ...base,
          showHelp: true,
          error: "Invalid --remote-bot value. Expected disable|keep|new-token",
        };
      }
      remoteBotMode = parsedMode;
      currentIndex += 2;
      continue;
    }

    return {
      ...base,
      showHelp: true,
      error: t("cli.args.unknown_option", { value: token ?? "" }),
    };
  }

  if (!serverKeyPath && !serverIp.match(/^[a-zA-Z0-9_-]+$/)) {
    return {
      ...base,
      showHelp: true,
      error: "Option --key is required for server add when not using an alias",
    };
  }

  return {
    ...base,
    serverAction: "add",
    serverIp,
    serverKeyPath,
    serverName,
    serverId,
    dryRun,
    remoteBotMode,
    remoteBotTokenEnv,
    useGit,
  };
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const args = [...argv];
  let command: CliCommand = "start";
  let mode: RuntimeMode | undefined;
  let daemon = false;
  let showHelp = false;
  let currentIndex = 0;

  const firstArg = args[0];
  if (firstArg && !firstArg.startsWith("-")) {
    if (!isCliCommand(firstArg)) {
      return {
        command,
        daemon,
        showHelp: true,
        error: t("cli.args.unknown_command", { value: firstArg }),
      };
    }

    command = firstArg;
    currentIndex = 1;
  }

  if (command === "server") {
    return parseServerAddArgs(args);
  }

  if (command === "book-album-backfill") {
    const bookId = args[1];
    const usage = "Usage: book-album-backfill <book-id> [--live] [--group <index>]";
    let live = false;
    let group: number | undefined;
    let clearRejectedGroup: number | undefined;
    for (let index = 2; index < args.length; index += 1) {
      const token = args[index];
      const value = args[index + 1];
      if (token === "--live") {
        live = true;
      } else if (token === "--group" && value !== undefined && /^\d+$/.test(value)) {
        group = Number(value);
        index += 1;
      } else if (token === "--clear-rejected-group" && value !== undefined && /^\d+$/.test(value)) {
        clearRejectedGroup = Number(value);
        index += 1;
      } else {
        return { command, daemon: false, showHelp: true, error: usage };
      }
    }
    if (!bookId) return { command, daemon: false, showHelp: true, error: usage };
    return { command, daemon: false, showHelp: false, bookId, live, group, clearRejectedGroup };
  }

  if (command === "book-mark-delivered") {
    const bookId = args[1];
    const usage = "Usage: book-mark-delivered <book-id> --groups <list> [--confirm]";
    let groups: number[] | undefined;
    let confirm = false;
    for (let index = 2; index < args.length; index += 1) {
      const token = args[index];
      const value = args[index + 1];
      if (token === "--confirm") {
        confirm = true;
      } else if (token === "--groups" && value !== undefined && /^\d+(,\d+)*$/.test(value)) {
        groups = value.split(",").map(Number);
        index += 1;
      } else {
        return { command, daemon: false, showHelp: true, error: usage };
      }
    }
    if (!bookId || !groups) return { command, daemon: false, showHelp: true, error: usage };
    return { command, daemon: false, showHelp: false, bookId, groups, confirm };
  }

  if (command === "book-album-resolve") {
    const bookId = args[1];
    const usage = "Usage: book-album-resolve <book-id> --group <index> --outcome sent|not-sent [--confirm]";
    let group: number | undefined;
    let outcome: "sent" | "not-sent" | undefined;
    let confirm = false;
    for (let index = 2; index < args.length; index += 1) {
      const token = args[index];
      const value = args[index + 1];
      if (token === "--confirm") {
        confirm = true;
      } else if (token === "--group" && value !== undefined && /^\d+$/.test(value)) {
        group = Number(value);
        index += 1;
      } else if (token === "--outcome" && (value === "sent" || value === "not-sent")) {
        outcome = value;
        index += 1;
      } else {
        return { command, daemon: false, showHelp: true, error: usage };
      }
    }
    if (!bookId || group === undefined || outcome === undefined) {
      return { command, daemon: false, showHelp: true, error: usage };
    }
    return { command, daemon: false, showHelp: false, bookId, group, outcome, confirm };
  }

  while (currentIndex < args.length) {
    const token = args[currentIndex];

    if (token === "--help" || token === "-h") {
      showHelp = true;
      currentIndex += 1;
      continue;
    }

    if (token === "--daemon") {
      daemon = true;
      currentIndex += 1;
      continue;
    }

    if (token === "--mode") {
      const modeValue = args[currentIndex + 1];
      if (!modeValue || modeValue.startsWith("-")) {
        return {
          command,
          daemon,
          mode,
          showHelp: true,
          error: t("cli.args.mode_requires_value"),
        };
      }

      const parsedMode = normalizeMode(modeValue);
      if (!parsedMode) {
        return {
          command,
          daemon,
          mode,
          showHelp: true,
          error: t("cli.args.invalid_mode", { value: modeValue }),
        };
      }

      mode = parsedMode;
      currentIndex += 2;
      continue;
    }

    if (token.startsWith("--mode=")) {
      const modeValue = token.slice("--mode=".length);
      const parsedMode = normalizeMode(modeValue);
      if (!parsedMode) {
        return {
          command,
          daemon,
          mode,
          showHelp: true,
          error: t("cli.args.invalid_mode", { value: modeValue }),
        };
      }

      mode = parsedMode;
      currentIndex += 1;
      continue;
    }

    return {
      command,
      daemon,
      mode,
      showHelp: true,
      error: t("cli.args.unknown_option", { value: token }),
    };
  }

  if (command !== "start" && command !== "config" && mode) {
    return {
      command,
      daemon,
      mode,
      showHelp: true,
      error: t("cli.args.mode_only_start"),
    };
  }

  if (command !== "start" && daemon) {
    return {
      command,
      daemon,
      mode,
      showHelp: true,
      error: DAEMON_ONLY_START_ERROR,
    };
  }

  return {
    command,
    daemon,
    mode,
    showHelp,
  };
}
