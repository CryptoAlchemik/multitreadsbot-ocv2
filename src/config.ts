import dotenv from "dotenv";
import { removeEmptyEnvVars } from "./runtime/env.js";
import { getRuntimePaths } from "./runtime/paths.js";
import { resolveMcpDownloadRoot } from "./runtime/mcp-download-root.js";
import { normalizeLocale, type Locale } from "./i18n/index.js";
import { resolveTimezone } from "./runtime/timezone.js";
import { resolveGeminiKeysDir } from "./runtime/gemini-keys-dir.js";
import { resolveGoogleTranslateSettings } from "./runtime/google-translate-config.js";

const runtimePaths = getRuntimePaths();
removeEmptyEnvVars([
  "OPENCODE_SERVER_PASSWORD",
  "OPENCODE_SERVER_USERNAME",
  "OPENCHAMBER_UI_PASSWORD",
  "TELEGRAM_BOT_TOKEN",
  "STT_API_KEY",
  "TTS_API_KEY",
  "TTS_GEMINI_API_KEY",
  "TTS_GCLOUD_API_KEY",
  "GOOGLE_TRANSLATE_API_KEY",
  "ASK_API_KEY",
  "CLIPROXY_API_KEY",
]);
dotenv.config({ path: runtimePaths.envFilePath, quiet: true });

export type MessageFormatMode = "raw" | "markdown";

export type TtsProvider = "openai" | "gemini" | "gcloud" | "piper";

export type TtsAudioFormat = "mp3" | "m4a" | "ogg";

export type UploadStorageMode = "bot" | "project";

export type { GoogleTranslateMode } from "./runtime/google-translate-config.js";

function resolveTtsAudioFormat(value: string): {
  format: TtsAudioFormat;
  invalidValue: string | null;
} {
  const normalized = value.trim().toLowerCase();

  if (!normalized) {
    return { format: "mp3", invalidValue: null };
  }

  if (normalized === "mp3" || normalized === "m4a" || normalized === "ogg") {
    return { format: normalized, invalidValue: null };
  }

  return { format: "mp3", invalidValue: value };
}

function getOptionalTtsProviderEnvVar(key: string, defaultValue: TtsProvider): TtsProvider {
  const value = getEnvVar(key, false);

  if (!value) {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();
  if (
    normalized === "openai" ||
    normalized === "gemini" ||
    normalized === "gcloud" ||
    normalized === "piper"
  ) {
    return normalized;
  }

  return defaultValue;
}

function getEnvVar(key: string, required: boolean = true): string {
  const value = process.env[key];
  if (required && !value) {
    throw new Error(
      `Missing required environment variable: ${key} (expected in ${runtimePaths.envFilePath})`,
    );
  }
  return value || "";
}

function getOptionalPositiveIntEnvVar(key: string, defaultValue: number): number {
  const value = getEnvVar(key, false);

  if (!value) {
    return defaultValue;
  }

  const parsedValue = Number.parseInt(value, 10);
  if (Number.isNaN(parsedValue) || parsedValue <= 0) {
    return defaultValue;
  }

  return parsedValue;
}

function getOptionalNonNegativeIntEnvVarFromKeys(keys: string[], defaultValue: number): number {
  for (const key of keys) {
    const value = getEnvVar(key, false);
    if (!value) {
      continue;
    }

    const parsedValue = Number.parseInt(value, 10);
    if (Number.isNaN(parsedValue) || parsedValue < 0) {
      return defaultValue;
    }

    return parsedValue;
  }

  return defaultValue;
}

function getOptionalLocaleEnvVar(key: string, defaultValue: Locale): Locale {
  const value = getEnvVar(key, false);
  return normalizeLocale(value, defaultValue);
}

function getOptionalPositiveIntListEnvVar(key: string): number[] {
  const value = getEnvVar(key, false);
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((item) => Number.isInteger(item) && item > 0);
}

function getOptionalIntListEnvVar(key: string): number[] {
  const value = getEnvVar(key, false);
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((item) => Number.isInteger(item) && item !== 0);
}

function getAskAccessModeEnvVar(): "open" | "allowed" {
  return getEnvVar("ASK_ACCESS_MODE", false).trim().toLowerCase() === "allowed"
    ? "allowed"
    : "open";
}

function getOptionalIntEnvVar(key: string): number | undefined {
  const value = getEnvVar(key, false);
  if (!value) {
    return undefined;
  }

  const parsedValue = Number.parseInt(value, 10);
  if (Number.isNaN(parsedValue)) {
    return undefined;
  }

  return parsedValue;
}

function getOptionalBooleanEnvVar(key: string, defaultValue: boolean): boolean {
  const value = getEnvVar(key, false);

  if (!value) {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();

  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return defaultValue;
}

function getLocalHttpUrlEnvVar(key: string, defaultValue: string): string {
  const value = getEnvVar(key, false).trim() || defaultValue;
  try {
    const url = new URL(value);
    if (
      url.protocol === "http:" &&
      ["127.0.0.1", "::1", "localhost"].includes(url.hostname) &&
      !url.username &&
      !url.password
    ) {
      return url.toString();
    }
  } catch {
    // Invalid environment values use the safe local default.
  }
  return defaultValue;
}

function getOptionalMessageFormatModeEnvVar(
  key: string,
  defaultValue: MessageFormatMode,
): MessageFormatMode {
  const value = getEnvVar(key, false);

  if (!value) {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "raw" || normalized === "markdown") {
    return normalized;
  }

  return defaultValue;
}

function getOptionalModelRefEnvVar(
  key: string,
  defaultValue: string,
): { providerID: string; modelID: string } | null {
  const value = (process.env[key] ?? defaultValue).trim();
  const separatorIndex = value.indexOf("/");

  if (separatorIndex <= 0 || separatorIndex === value.length - 1) {
    return null;
  }

  return {
    providerID: value.slice(0, separatorIndex),
    modelID: value.slice(separatorIndex + 1),
  };
}

const googleTranslator = resolveGoogleTranslateSettings(process.env, runtimePaths.envFilePath);

const ttsAudioFormat = resolveTtsAudioFormat(getEnvVar("TTS_AUDIO_FORMAT", false));

/** Invalid values fall back to "bot"; the warning is logged by upload-storage (logger imports config). */
function resolveUploadStorage(value: string): {
  mode: UploadStorageMode;
  invalidValue: string | null;
} {
  const normalized = value.trim().toLowerCase();
  if (normalized === "project") {
    return { mode: "project", invalidValue: null };
  }
  if (normalized === "" || normalized === "bot") {
    return { mode: "bot", invalidValue: null };
  }
  return { mode: "bot", invalidValue: value.trim() };
}

const uploadStorage = resolveUploadStorage(getEnvVar("TELEGRAM_UPLOAD_STORAGE", false));

export const DEFAULT_MCP_DOWNLOAD_ROOT = "/var/opt/.mcp/mcp-telegram/downloads";

export const config = {
  timezone: resolveTimezone(getEnvVar("TIMEZONE", false)),
  telegram: {
    token: getEnvVar("TELEGRAM_BOT_TOKEN"),
    allowedUserId: parseInt(getEnvVar("TELEGRAM_ALLOWED_USER_ID"), 10),
    allowedUserIds: [
      ...new Set([
        parseInt(getEnvVar("TELEGRAM_ALLOWED_USER_ID"), 10),
        ...getOptionalPositiveIntListEnvVar("TELEGRAM_ALLOWED_USER_IDS"),
      ]),
    ],
    primaryChatId: getOptionalIntEnvVar("TELEGRAM_PRIMARY_CHAT_ID"),
    proxyUrl: getEnvVar("TELEGRAM_PROXY_URL", false),
  },
  opencode: {
    apiUrl: getEnvVar("OPENCODE_API_URL", false) || "http://localhost:4096",
    username: getEnvVar("OPENCODE_SERVER_USERNAME", false) || "opencode",
    password: getEnvVar("OPENCODE_SERVER_PASSWORD", false),
    model: {
      provider: getEnvVar("OPENCODE_MODEL_PROVIDER", true), // Required
      modelId: getEnvVar("OPENCODE_MODEL_ID", true), // Required
    },
  },
  server: {
    logLevel: getEnvVar("LOG_LEVEL", false) || "info",
  },
  bot: {
    sessionsListLimit: getOptionalPositiveIntEnvVar("SESSIONS_LIST_LIMIT", 10),
    projectsListLimit: getOptionalPositiveIntEnvVar("PROJECTS_LIST_LIMIT", 10),
    commandsListLimit: getOptionalPositiveIntEnvVar("COMMANDS_LIST_LIMIT", 10),
    openBrowserRoots: getEnvVar("OPEN_BROWSER_ROOTS", false),
    responseStreamThrottleMs: getOptionalPositiveIntEnvVar("RESPONSE_STREAM_THROTTLE_MS", 1000),
    bashToolDisplayMaxLength: getOptionalPositiveIntEnvVar("BASH_TOOL_DISPLAY_MAX_LENGTH", 128),
    scheduledTaskExecutionTimeoutMinutes: getOptionalPositiveIntEnvVar(
      "SCHEDULED_TASK_EXECUTION_TIMEOUT_MINUTES",
      120,
    ),
    scheduledTasksPollIntervalSec: getOptionalPositiveIntEnvVar(
      "SCHEDULED_TASK_POLL_INTERVAL_SEC",
      30,
    ),
    locale: getOptionalLocaleEnvVar("BOT_LOCALE", "en"),
    serviceMessagesIntervalSec: getOptionalNonNegativeIntEnvVarFromKeys(
      ["SERVICE_MESSAGES_INTERVAL_SEC", "TOOL_MESSAGES_INTERVAL_SEC"],
      5,
    ),
    hideThinkingMessages: getOptionalBooleanEnvVar("HIDE_THINKING_MESSAGES", false),
    hideToolCallMessages: getOptionalBooleanEnvVar("HIDE_TOOL_CALL_MESSAGES", false),
    hideToolFileMessages: getOptionalBooleanEnvVar("HIDE_TOOL_FILE_MESSAGES", false),
    messageFormatMode: getOptionalMessageFormatModeEnvVar("MESSAGE_FORMAT_MODE", "markdown"),
  },
  files: {
    maxFileSizeKb: parseInt(getEnvVar("CODE_FILE_MAX_SIZE_KB", false) || "100", 10),
    uploadStorage: uploadStorage.mode,
    uploadStorageInvalidValue: uploadStorage.invalidValue,
    uploadDir: getEnvVar("TELEGRAM_UPLOAD_DIR", false) || ".telegram-uploads",
  },
  stt: {
    apiUrl: getEnvVar("STT_API_URL", false),
    apiKey: getEnvVar("STT_API_KEY", false),
    model: getEnvVar("STT_MODEL", false) || "small",
    language: getEnvVar("STT_LANGUAGE", false),
    notePrompt: getEnvVar("STT_NOTE_PROMPT", false),
    googleApiKey: getEnvVar("STT_GOOGLE_API_KEY", false),
    googleApiUrl: getEnvVar("STT_GOOGLE_API_URL", false),
  },
  tts: {
    provider: getOptionalTtsProviderEnvVar("TTS_PROVIDER", "openai"),
    apiUrl: getEnvVar("TTS_API_URL", false),
    apiKey: getEnvVar("TTS_API_KEY", false),
    model: getEnvVar("TTS_MODEL", false) || "gpt-4o-mini-tts",
    voice: getEnvVar("TTS_VOICE", false) || "alloy",
    geminiApiUrl: getEnvVar("TTS_GEMINI_API_URL", false),
    geminiApiKey: getEnvVar("TTS_GEMINI_API_KEY", false),
    geminiModel: getEnvVar("TTS_GEMINI_MODEL", false) || "gemini-2.5-flash-preview-tts",
    geminiVoice: getEnvVar("TTS_GEMINI_VOICE", false) || "Kore",
    geminiKeysDir: resolveGeminiKeysDir(getEnvVar("TTS_GEMINI_KEYS_DIR", false), runtimePaths.appHome),
    gcloudApiUrl: getEnvVar("TTS_GCLOUD_API_URL", false),
    gcloudApiKey: getEnvVar("TTS_GCLOUD_API_KEY", false),
    gcloudVoice: getEnvVar("TTS_GCLOUD_VOICE", false) || "ru-RU-Wavenet-A",
    gcloudLanguageCode: getEnvVar("TTS_GCLOUD_LANGUAGE_CODE", false) || "ru-RU",
    piperApiUrl: getEnvVar("TTS_PIPER_API_URL", false) || "http://127.0.0.1:5005",
    piperVoice: getEnvVar("TTS_PIPER_VOICE", false) || "ru_RU-irina-medium",
    piperStartCmd: getEnvVar("TTS_PIPER_START_CMD", false),
    piperIdleSeconds: getOptionalPositiveIntEnvVar("TTS_PIPER_IDLE_SECONDS", 300),
    piperKeepLoaded: getOptionalBooleanEnvVar("TTS_PIPER_KEEP_LOADED", false),
    audioFormat: ttsAudioFormat.format,
    audioFormatInvalidValue: ttsAudioFormat.invalidValue,
    ffmpegPath: getEnvVar("FFMPEG_PATH", false) || "ffmpeg",
  },
  translator: {
    googleMode: googleTranslator.mode,
    googleApiKey: googleTranslator.apiKey,
  },
  transcribe: {
    directory: getEnvVar("TRANSCRIBE_DIRECTORY", false) || "/var/opt/opencode-scratch/transcribe",
    mcpTelegramUrl: getLocalHttpUrlEnvVar("MCP_TELEGRAM_URL", "http://127.0.0.1:8092/mcp"),
    mcpDownloadRoot: resolveMcpDownloadRoot(
      process.env.MCP_TELEGRAM_DOWNLOAD_ROOT?.trim() || DEFAULT_MCP_DOWNLOAD_ROOT,
    ),
  },
  pdf: {
    fallbackModel: getOptionalModelRefEnvVar(
      "PDF_MODEL",
      "opencode/muse-spark-1.3-contributor-free",
    ),
    /** Vision model for book chart explanations when the translator model takes no images; empty turns page images off. */
    figureModel: getOptionalModelRefEnvVar("BOOK_FIGURE_MODEL", ""),
  },
  quotas: {
    opencodeDbPath:
      getEnvVar("OPENCODE_DB_PATH", false) || "/root/.local/share/opencode/opencode.db",
    cliproxyManagementUrl:
      getEnvVar("CLIPROXY_MANAGEMENT_URL", false) || "http://164.215.97.195:8317",
    cliproxyManagementKey: getEnvVar("CLIPROXY_MANAGEMENT_KEY", false),
  },
  trans: {
    enabled: getOptionalBooleanEnvVar("TRANS_ENABLED", true),
    /** "open": every chat member; "allowed": ask admins, ask allowed users and TRANS allowed users (see /ask access). */
    accessMode: getEnvVar("TRANS_ACCESS_MODE", false).trim().toLowerCase() === "allowed" ? "allowed" as const : "open" as const,
    /** Empty list means every chat the bot is a member of. */
    allowedChatIds: getOptionalIntListEnvVar("TRANS_ALLOWED_CHAT_IDS"),
    userRatePerHour: getOptionalPositiveIntEnvVar("TRANS_USER_RATE_PER_HOUR", 10), // L-73
    maxConcurrent: getOptionalPositiveIntEnvVar("TRANS_MAX_CONCURRENT", 2), // L-74
    youtube: {
      enabled: getOptionalBooleanEnvVar("TRANS_YOUTUBE_ENABLED", true),
      path: getEnvVar("YTDLP_PATH", false) || "/var/opt/yt-dlp/venv/bin/yt-dlp",
      /** JavaScript runtime yt-dlp uses to solve YouTube's challenges (`RUNTIME` or `RUNTIME:PATH`). */
      jsRuntime: getEnvVar("YTDLP_JS_RUNTIME", false) || "node",
      /** Netscape cookie file of a logged-in YouTube account; datacenter IPs are otherwise asked to sign in. */
      cookiesPath: getEnvVar("YTDLP_COOKIES_PATH", false) || "/var/opt/yt-dlp/cookies.txt",
      /** Proxy list (one per line). When set, every download goes through these proxies and never direct. */
      proxiesFile: getEnvVar("YTDLP_PROXIES_FILE", false),
      maxDurationSeconds: getOptionalPositiveIntEnvVar("TRANS_YT_MAX_DURATION_S", 3600), // L-75
      maxBytes: getOptionalPositiveIntEnvVar("TRANS_YT_MAX_BYTES", 104_857_600), // L-76
      timeoutMs: getOptionalPositiveIntEnvVar("TRANS_YT_TIMEOUT_MS", 300_000), // L-77
    },
  },
  ask: {
    enabled: getOptionalBooleanEnvVar("ASK_ENABLED", true),
    /** "open": every chat member; "allowed": only ask admins and allowed users. Admins may override at runtime. */
    accessMode: getAskAccessModeEnvVar(),
    /** Empty list means every chat the bot is a member of. */
    allowedChatIds: getOptionalIntListEnvVar("ASK_ALLOWED_CHAT_IDS"),
    allowedUserIds: getOptionalPositiveIntListEnvVar("ASK_ALLOWED_USER_IDS"),
    apiUrl: (getEnvVar("ASK_API_URL", false) || "http://127.0.0.1:8317/v1").replace(/\/+$/, ""),
    apiKey: getEnvVar("ASK_API_KEY", false) || getEnvVar("CLIPROXY_API_KEY", false),
    model: getEnvVar("ASK_MODEL", false) || getEnvVar("OPENCODE_MODEL_ID", true),
    systemPromptPath:
      getEnvVar("ASK_SYSTEM_PROMPT_PATH", false) || "/var/opt/Agents-kit/bot-prompts/ask-system.md",
    maxContextNodes: getOptionalPositiveIntEnvVar("ASK_CONTEXT_MAX_NODES", 30),
    maxContextChars: getOptionalPositiveIntEnvVar("ASK_CONTEXT_MAX_CHARS", 60000),
    maxInputChars: getOptionalPositiveIntEnvVar("ASK_INPUT_MAX_CHARS", 12000),
    maxOutputTokens: getOptionalPositiveIntEnvVar("ASK_MAX_OUTPUT_TOKENS", 4096),
    timeoutMs: getOptionalPositiveIntEnvVar("ASK_TIMEOUT_MS", 120000),
    maxConcurrent: getOptionalPositiveIntEnvVar("ASK_MAX_CONCURRENT", 4),
    userRatePerHour: getOptionalPositiveIntEnvVar("ASK_USER_RATE_PER_HOUR", 30),
    maxImageBytes: getOptionalPositiveIntEnvVar("ASK_IMAGE_MAX_BYTES", 5 * 1024 * 1024),
    maxImages: getOptionalPositiveIntEnvVar("ASK_MAX_IMAGES", 4),
  },
  orchestrator: {
    directory: getEnvVar("ORCHESTRATOR_DIRECTORY", false) || "",
  },
  serverMonitor: {
    enabled: getOptionalBooleanEnvVar("SERVER_MONITOR_ENABLED", false),
    intervalMs: getOptionalPositiveIntEnvVar("SERVER_MONITOR_INTERVAL_MS", 3600000),
    biohackingServerId: getEnvVar("BIOHACKING_SERVER_ID", false) || "server-her",
    failoverScriptPath:
      getEnvVar("BIOHACKING_FAILOVER_SCRIPT_PATH", false) ||
      "/usr/local/bin/biohacking-failover.sh",
  },
};
