#!/usr/bin/env node

import type { RuntimeMode } from "./runtime/mode.js";
import { parseCliArgs } from "./cli/args.js";
import { resolveRuntimeMode, setRuntimeMode } from "./runtime/mode.js";
import { getRuntimePaths } from "./runtime/paths.js";
import { t } from "./i18n/index.js";

// Same home the running bot gets from the stack's OCV2_BOT_CMD (OPENCODE_TELEGRAM_HOME).
const BOT_HOME_DIR = "/root/.config/multitreadsbot-ocv2";
const EXIT_SUCCESS = 0;
const EXIT_RUNTIME_ERROR = 1;
const EXIT_INVALID_ARGS = 2;

function writeStdout(message: string): void {
  process.stdout.write(`${message}\n`);
}

function writeStderr(message: string): void {
  process.stderr.write(`${message}\n`);
}

const CLI_USAGE = `Usage:
  opencode-telegram-group-topics-bot [start] [--daemon] [--mode installed|sources]
  opencode-telegram-group-topics-bot status
  opencode-telegram-group-topics-bot stop
  opencode-telegram-group-topics-bot config [--mode installed|sources]
  opencode-telegram-group-topics-bot server add <ip> --key <path> [--id <id>] [--name <name>] [--dry-run]
  opencode-telegram-group-topics-bot book-album-backfill <book-id> [--live] [--group <index>] [--clear-rejected-group <index>]
  opencode-telegram-group-topics-bot book-album-resolve <book-id> --group <index> --outcome sent|not-sent [--confirm]
  opencode-telegram-group-topics-bot book-mark-delivered <book-id> --groups <list> [--confirm]

Notes:
  - No command defaults to start
  - start runs in foreground by default
  - --daemon is supported only for the installed runtime`;

const CLI_MESSAGES = {
  daemonRequiresInstalled:
    "Daemon mode is supported only for the installed runtime. Use `opencode-telegram-group-topics-bot start` for foreground source runs.",
  unknownServiceError: "Unknown service error.",
  cleanupStale: "Removed stale daemon state file.",
  cleanupInvalid: "Removed invalid daemon state file.",
  startSuccess: "OpenCode Telegram Group Topics Bot daemon started.",
  startAlreadyRunning: "OpenCode Telegram Group Topics Bot daemon is already running.",
  statusRunning: "Service status: running",
  statusStopped: "Service status: stopped",
  stopSuccess: "OpenCode Telegram Group Topics Bot daemon stopped.",
  stopAlreadyStopped: "OpenCode Telegram Group Topics Bot daemon is not running.",
  linePid: (pid: number) => `PID: ${pid}`,
  lineStartedAt: (startedAt: string) => `Started at: ${startedAt}`,
  lineUptimeSec: (seconds: number) => `Uptime: ${seconds} sec`,
  lineLogFile: (filePath: string) => `Log file: ${filePath}`,
  lineAppHome: (appHome: string) => `App home: ${appHome}`,
  serverAddSuccess: (name: string, id: string, passwordEnv: string) =>
    `Server added: ${name} (${id})\nPassword env var: ${passwordEnv}`,
  serverAddDryRun: (name: string, id: string, passwordEnv: string) =>
    `Server add dry-run: ${name} (${id})\nPassword env var: ${passwordEnv}`,
  serverAddFailure: (stage: string, error: string) => `Server add failed at ${stage}: ${error}`,
} as const;

function printUsage(): void {
  writeStdout(CLI_USAGE);
}

function formatServiceCleanupMessage(cleanupReason: "stale" | "invalid" | null): string | null {
  if (cleanupReason === "stale") {
    return CLI_MESSAGES.cleanupStale;
  }

  if (cleanupReason === "invalid") {
    return CLI_MESSAGES.cleanupInvalid;
  }

  return null;
}

function formatServiceDetails(details: {
  pid: number;
  startedAt: string;
  logFilePath: string;
  appHome: string;
}): string {
  const uptimeSec = Math.max(0, Math.floor((Date.now() - Date.parse(details.startedAt)) / 1000));

  return [
    CLI_MESSAGES.linePid(details.pid),
    CLI_MESSAGES.lineStartedAt(details.startedAt),
    CLI_MESSAGES.lineUptimeSec(uptimeSec),
    CLI_MESSAGES.lineLogFile(details.logFilePath),
    CLI_MESSAGES.lineAppHome(details.appHome),
  ].join("\n");
}

function writeOptionalLine(message: string | null): void {
  if (message) {
    writeStdout(message);
  }
}

async function runStartCommand(mode: RuntimeMode | undefined, daemon: boolean): Promise<number> {
  const modeResult = resolveRuntimeMode({
    defaultMode: "installed",
    explicitMode: mode,
  });

  if (modeResult.error) {
    throw new Error(modeResult.error);
  }

  setRuntimeMode(modeResult.mode);

  if (daemon && modeResult.mode !== "installed") {
    throw new Error(CLI_MESSAGES.daemonRequiresInstalled);
  }

  const { ensureRuntimeConfigForStart } = await import("./runtime/bootstrap.js");
  await ensureRuntimeConfigForStart();

  if (daemon) {
    const { startBotDaemon } = await import("./service/manager.js");
    const result = await startBotDaemon(modeResult.mode);
    const cleanupMessage = formatServiceCleanupMessage(result.cleanupReason);
    const runtimePaths = getRuntimePaths();

    writeOptionalLine(cleanupMessage);

    if (!result.success) {
      if (result.alreadyRunning && result.service) {
        writeStdout(CLI_MESSAGES.startAlreadyRunning);
        writeStdout("");
        writeStdout(
          formatServiceDetails({
            pid: result.service.pid,
            startedAt: result.service.startedAt,
            logFilePath: result.service.logFilePath,
            appHome: runtimePaths.appHome,
          }),
        );
        return EXIT_SUCCESS;
      }

      throw new Error(result.error || CLI_MESSAGES.unknownServiceError);
    }

    if (!result.service) {
      throw new Error(CLI_MESSAGES.unknownServiceError);
    }

    writeStdout(CLI_MESSAGES.startSuccess);
    writeStdout("");
    writeStdout(
      formatServiceDetails({
        pid: result.service.pid,
        startedAt: result.service.startedAt,
        logFilePath: result.service.logFilePath,
        appHome: runtimePaths.appHome,
      }),
    );
    return EXIT_SUCCESS;
  }

  const { startBotApp } = await import("./app/start-bot-app.js");
  await startBotApp();
  return EXIT_SUCCESS;
}

async function runConfigCommand(mode?: RuntimeMode): Promise<number> {
  setRuntimeMode(mode ?? "installed");

  const { runConfigWizardCommand } = await import("./runtime/bootstrap.js");
  await runConfigWizardCommand();
  return EXIT_SUCCESS;
}

async function runStatusCommand(): Promise<number> {
  setRuntimeMode("installed");

  const { getBotServiceStatus } = await import("./service/manager.js");
  const runtimePaths = getRuntimePaths();
  const status = await getBotServiceStatus();

  writeOptionalLine(formatServiceCleanupMessage(status.cleanupReason));

  if (status.status !== "running" || !status.service) {
    writeStdout(CLI_MESSAGES.statusStopped);
    writeStdout(CLI_MESSAGES.lineAppHome(runtimePaths.appHome));
    return EXIT_SUCCESS;
  }

  writeStdout(CLI_MESSAGES.statusRunning);
  writeStdout("");
  writeStdout(
    formatServiceDetails({
      pid: status.service.pid,
      startedAt: status.service.startedAt,
      logFilePath: status.service.logFilePath,
      appHome: runtimePaths.appHome,
    }),
  );
  return EXIT_SUCCESS;
}

async function runStopCommand(): Promise<number> {
  setRuntimeMode("installed");

  const { stopBotDaemon } = await import("./service/manager.js");
  const result = await stopBotDaemon();

  writeOptionalLine(formatServiceCleanupMessage(result.cleanupReason));

  if (!result.success) {
    throw new Error(result.error || CLI_MESSAGES.unknownServiceError);
  }

  if (result.alreadyStopped) {
    writeStdout(CLI_MESSAGES.stopAlreadyStopped);
    return EXIT_SUCCESS;
  }

  writeStdout(CLI_MESSAGES.stopSuccess);
  return EXIT_SUCCESS;
}

async function runServerCommand(parsedArgs: ReturnType<typeof parseCliArgs>): Promise<number> {
  if (parsedArgs.serverAction !== "add" || !parsedArgs.serverIp) {
    writeStderr("Usage: server add <ip or alias> [--key <path>]");
    return EXIT_INVALID_ARGS;
  }

  const { addServer } = await import("./server/onboarding/service.js");
  const { parseServerIp } = await import("./server/onboarding/derive.js");
  const isIp = parseServerIp(parsedArgs.serverIp) !== null;

  const result = await addServer(
    {
      ip: isIp ? parsedArgs.serverIp : undefined,
      alias: !isIp ? parsedArgs.serverIp : undefined,
      sshKeyPath: parsedArgs.serverKeyPath,
      serverId: parsedArgs.serverId,
      serverName: parsedArgs.serverName,
      dryRun: parsedArgs.dryRun,
      remoteBotMode: parsedArgs.remoteBotMode,
      remoteBotTokenEnv: parsedArgs.remoteBotTokenEnv,
      useGit: parsedArgs.useGit,
    },
    {
      onProgress: (event) => {
        writeStdout(`[${event.stage}] ${event.message}`);
      },
    },
  );

  if (!result.success) {
    writeStderr(CLI_MESSAGES.serverAddFailure(result.stage, result.error));
    return EXIT_INVALID_ARGS;
  }

  writeStdout(
    result.dryRun
      ? CLI_MESSAGES.serverAddDryRun(result.server.name, result.server.id, result.passwordEnv)
      : CLI_MESSAGES.serverAddSuccess(result.server.name, result.server.id, result.passwordEnv),
  );
  return EXIT_SUCCESS;
}

export async function runCli(argv: string[]): Promise<number> {
  const parsedArgs = parseCliArgs(argv);

  if (parsedArgs.error) {
    writeStderr(parsedArgs.error);
  }

  if (parsedArgs.showHelp) {
    printUsage();
    return parsedArgs.error ? EXIT_INVALID_ARGS : EXIT_SUCCESS;
  }

  if (parsedArgs.command === "start") {
    return runStartCommand(parsedArgs.mode, parsedArgs.daemon);
  }

  if (parsedArgs.command === "config") {
    return runConfigCommand(parsedArgs.mode);
  }

  if (parsedArgs.command === "status") {
    return runStatusCommand();
  }

  if (parsedArgs.command === "server") {
    return runServerCommand(parsedArgs);
  }

  if (parsedArgs.command === "book-album-backfill") {
    setRuntimeMode("installed");
    process.env.OPENCODE_TELEGRAM_HOME ??= BOT_HOME_DIR;
    const [{ initBookProgressState, getBook }, { backfillCompletedBookAlbums, clearRejectedBackfillGroup }, { config: runtimeConfig }] = await Promise.all([
      import("./book/progress.js"),
      import("./book/telegram-audio-merge.js"),
      import("./config.js"),
    ]);
    const { getRuntimePaths } = await import("./runtime/paths.js");
    const statePath = `${getRuntimePaths().appHome}/book-state.json`;
    initBookProgressState(statePath);
    const book = getBook(parsedArgs.bookId ?? "");
    if (!book) throw new Error("Book id was not found in book progress state");
    if (parsedArgs.clearRejectedGroup !== undefined) {
      const cleared = await clearRejectedBackfillGroup(book, parsedArgs.clearRejectedGroup);
      writeStdout(JSON.stringify({ mode: "clear-rejected-group", bookId: book.id, group: parsedArgs.clearRejectedGroup, ...cleared }));
      return EXIT_SUCCESS;
    }
    if (!parsedArgs.live) {
      const { buildAlbumBatches } = await import("./book/final-album.js");
      const groups = buildAlbumBatches(book.chapters).map((batch) => batch.map(({ index }) => index));
      const sentGroups = new Set(book.telegramChapterAudioSentGroups ?? []);
      writeStdout(JSON.stringify({ mode: "dry-run", bookId: book.id, groups: groups.map((chapters, groupIndex) => ({ chapters, sent: sentGroups.has(groupIndex) })), sentGroups: [...sentGroups] }));
      return EXIT_SUCCESS;
    }
    const { Bot } = await import("grammy");
    const bot = new Bot(runtimeConfig.telegram.token);
    const result = await backfillCompletedBookAlbums(bot.api, book, { group: parsedArgs.group });
    writeStdout(JSON.stringify({ mode: "live", bookId: book.id, ...result }));
    return EXIT_SUCCESS;
  }

  if (parsedArgs.command === "book-album-resolve") {
    setRuntimeMode("installed");
    process.env.OPENCODE_TELEGRAM_HOME ??= BOT_HOME_DIR;
    const [{ initBookProgressState, getBook }, { resolveFinalAlbumGroup }] = await Promise.all([
      import("./book/progress.js"),
      import("./book/telegram-audio-merge.js"),
    ]);
    const { getRuntimePaths } = await import("./runtime/paths.js");
    initBookProgressState(`${getRuntimePaths().appHome}/book-state.json`);
    const book = getBook(parsedArgs.bookId ?? "");
    if (!book) throw new Error("Book id was not found in book progress state");
    const request = { group: parsedArgs.group ?? -1, outcome: parsedArgs.outcome ?? "sent", confirm: parsedArgs.confirm ?? false };
    const result = await resolveFinalAlbumGroup(book, request);
    writeStdout(JSON.stringify({ mode: request.confirm ? "resolve" : "plan", bookId: book.id, ...request, ...result }));
    return EXIT_SUCCESS;
  }

  if (parsedArgs.command === "book-mark-delivered") {
    setRuntimeMode("installed");
    process.env.OPENCODE_TELEGRAM_HOME ??= BOT_HOME_DIR;
    const [{ initBookProgressState, getBook }, { markFinalAlbumGroupsDelivered }] = await Promise.all([
      import("./book/progress.js"),
      import("./book/telegram-audio-merge.js"),
    ]);
    const { getRuntimePaths } = await import("./runtime/paths.js");
    initBookProgressState(`${getRuntimePaths().appHome}/book-state.json`);
    const book = getBook(parsedArgs.bookId ?? "");
    if (!book) throw new Error("Book id was not found in book progress state");
    const request = { groups: parsedArgs.groups ?? [], confirm: parsedArgs.confirm ?? false };
    const result = markFinalAlbumGroupsDelivered(book, request);
    writeStdout(JSON.stringify({ mode: request.confirm ? "write" : "plan", bookId: book.id, ...result }));
    return EXIT_SUCCESS;
  }

  return runStopCommand();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void runCli(process.argv.slice(2))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      if (error instanceof Error) {
        writeStderr(t("cli.error.prefix", { message: error.message }));
      } else {
        writeStderr(t("cli.error.prefix", { message: String(error) }));
      }

      process.exitCode = EXIT_RUNTIME_ERROR;
    });
}
