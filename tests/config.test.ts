import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadConfig() {
  vi.resetModules();
  const module = await import("../src/config.js");
  return module.config;
}

describe("config boolean env parsing", () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-config-env-"));
    const downloadRoot = path.join(homeDir, "downloads");
    fs.mkdirSync(downloadRoot);
    vi.stubEnv("MCP_TELEGRAM_DOWNLOAD_ROOT", downloadRoot);
    vi.stubEnv("OPENCODE_TELEGRAM_HOME", homeDir);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-telegram-token");
    vi.stubEnv("TELEGRAM_ALLOWED_USER_ID", "123456789");
    vi.stubEnv("OPENCODE_MODEL_PROVIDER", "test-provider");
    vi.stubEnv("OPENCODE_MODEL_ID", "test-model");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  it("uses visible UTC behavior when TIMEZONE is absent", async () => {
    vi.stubEnv("TIMEZONE", "");
    vi.stubEnv("TZ", "America/Los_Angeles");
    const config = await loadConfig();
    expect(config.timezone).toBe("UTC");
  });

  it("loads a valid shared TIMEZONE from process environment", async () => {
    vi.stubEnv("TIMEZONE", "Asia/Ho_Chi_Minh");
    const config = await loadConfig();
    expect(config.timezone).toBe("Asia/Ho_Chi_Minh");
  });

  it("loads TIMEZONE from the runtime-selected env file", async () => {
    fs.writeFileSync(path.join(homeDir, ".env"), "TIMEZONE=Asia/Ho_Chi_Minh\n");
    delete process.env.TIMEZONE;

    const config = await loadConfig();

    expect(config.timezone).toBe("Asia/Ho_Chi_Minh");
  });

  it("falls back to UTC for invalid TIMEZONE rather than host-local time", async () => {
    vi.stubEnv("TIMEZONE", "Not/A_Zone");
    const config = await loadConfig();
    expect(config.timezone).toBe("UTC");
  });

  it("fills an empty inherited env var from the .env file", async () => {
    // Given: an empty OPENCODE_SERVER_PASSWORD inherited from the launcher and a .env file with a real value
    fs.writeFileSync(path.join(homeDir, ".env"), "OPENCODE_SERVER_PASSWORD=from-dotenv\n");
    vi.stubEnv("OPENCODE_SERVER_PASSWORD", "");

    // When: the config is loaded
    const config = await loadConfig();

    // Then: the password comes from the .env file
    expect(config.opencode.password).toBe("from-dotenv");
  });

  it("keeps a non-empty inherited env var over the .env file", async () => {
    // Given: a non-empty OPENCODE_SERVER_PASSWORD and a conflicting .env value
    fs.writeFileSync(path.join(homeDir, ".env"), "OPENCODE_SERVER_PASSWORD=from-dotenv\n");
    vi.stubEnv("OPENCODE_SERVER_PASSWORD", "from-process");

    // When: the config is loaded
    const config = await loadConfig();

    // Then: the process env value wins
    expect(config.opencode.password).toBe("from-process");
  });

  it("uses false defaults for hide service message flags", async () => {
    vi.stubEnv("HIDE_THINKING_MESSAGES", "");
    vi.stubEnv("HIDE_TOOL_CALL_MESSAGES", "");
    vi.stubEnv("HIDE_TOOL_FILE_MESSAGES", "");

    const config = await loadConfig();

    expect(config.bot.hideThinkingMessages).toBe(false);
    expect(config.bot.hideToolCallMessages).toBe(false);
    expect(config.bot.hideToolFileMessages).toBe(false);
  });

  it("parses truthy values for hide service message flags", async () => {
    vi.stubEnv("HIDE_THINKING_MESSAGES", "YES");
    vi.stubEnv("HIDE_TOOL_CALL_MESSAGES", "1");
    vi.stubEnv("HIDE_TOOL_FILE_MESSAGES", "true");

    const config = await loadConfig();

    expect(config.bot.hideThinkingMessages).toBe(true);
    expect(config.bot.hideToolCallMessages).toBe(true);
    expect(config.bot.hideToolFileMessages).toBe(true);
  });

  it("parses falsy values for hide service message flags", async () => {
    vi.stubEnv("HIDE_THINKING_MESSAGES", "off");
    vi.stubEnv("HIDE_TOOL_CALL_MESSAGES", "0");
    vi.stubEnv("HIDE_TOOL_FILE_MESSAGES", "no");

    const config = await loadConfig();

    expect(config.bot.hideThinkingMessages).toBe(false);
    expect(config.bot.hideToolCallMessages).toBe(false);
    expect(config.bot.hideToolFileMessages).toBe(false);
  });

  it("falls back to defaults on invalid values", async () => {
    vi.stubEnv("HIDE_THINKING_MESSAGES", "banana");
    vi.stubEnv("HIDE_TOOL_CALL_MESSAGES", "nope");
    vi.stubEnv("HIDE_TOOL_FILE_MESSAGES", "maybe");

    const config = await loadConfig();

    expect(config.bot.hideThinkingMessages).toBe(false);
    expect(config.bot.hideToolCallMessages).toBe(false);
    expect(config.bot.hideToolFileMessages).toBe(false);
  });

  it("uses markdown as default message format mode", async () => {
    vi.stubEnv("MESSAGE_FORMAT_MODE", "");

    const config = await loadConfig();

    expect(config.bot.messageFormatMode).toBe("markdown");
  });

  it("parses markdown message format mode", async () => {
    vi.stubEnv("MESSAGE_FORMAT_MODE", "MARKDOWN");

    const config = await loadConfig();

    expect(config.bot.messageFormatMode).toBe("markdown");
  });

  it("falls back to markdown on invalid message format mode", async () => {
    vi.stubEnv("MESSAGE_FORMAT_MODE", "html");

    const config = await loadConfig();

    expect(config.bot.messageFormatMode).toBe("markdown");
  });

  it("parses supported locale from BOT_LOCALE", async () => {
    vi.stubEnv("BOT_LOCALE", "ru");

    const config = await loadConfig();

    expect(config.bot.locale).toBe("ru");
  });

  it("normalizes regional locale tags", async () => {
    vi.stubEnv("BOT_LOCALE", "ru-RU");

    const config = await loadConfig();

    expect(config.bot.locale).toBe("ru");
  });

  it("falls back to default locale on unsupported value", async () => {
    vi.stubEnv("BOT_LOCALE", "pt");

    const config = await loadConfig();

    expect(config.bot.locale).toBe("en");
  });

  it("accepts French locale from BOT_LOCALE", async () => {
    vi.stubEnv("BOT_LOCALE", "fr");

    const config = await loadConfig();

    expect(config.bot.locale).toBe("fr");
  });

  it("uses .telegram-uploads as default upload directory", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_DIR", "");

    const config = await loadConfig();

    expect(config.files.uploadDir).toBe(".telegram-uploads");
  });

  it("uses the shared local MCP Telegram endpoint by default", async () => {
    vi.stubEnv("MCP_TELEGRAM_URL", "");
    const config = await loadConfig();
    expect(config.transcribe.mcpTelegramUrl).toBe("http://127.0.0.1:8092/mcp");
  });

  it("allows configuring the shared MCP Telegram endpoint", async () => {
    vi.stubEnv("MCP_TELEGRAM_URL", "http://localhost:8092/mcp");
    const config = await loadConfig();
    expect(config.transcribe.mcpTelegramUrl).toBe("http://localhost:8092/mcp");
  });

  it.each(["https://127.0.0.1:8092/mcp", "http://example.com/mcp", "not a URL"])(
    "uses the safe local default for an invalid shared MCP endpoint (%s)",
    async (value) => {
      vi.stubEnv("MCP_TELEGRAM_URL", value);
      const config = await loadConfig();
      expect(config.transcribe.mcpTelegramUrl).toBe("http://127.0.0.1:8092/mcp");
    },
  );

  it("reads TELEGRAM_UPLOAD_DIR", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_DIR", "uploads");

    const config = await loadConfig();

    expect(config.files.uploadDir).toBe("uploads");
  });

  it("uses bot storage as the default upload storage", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_STORAGE", "");

    const config = await loadConfig();

    expect(config.files.uploadStorage).toBe("bot");
    expect(config.files.uploadStorageInvalidValue).toBeNull();
  });

  it("reads TELEGRAM_UPLOAD_STORAGE=project", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_STORAGE", "project");

    const config = await loadConfig();

    expect(config.files.uploadStorage).toBe("project");
    expect(config.files.uploadStorageInvalidValue).toBeNull();
  });

  it("reads TELEGRAM_UPLOAD_STORAGE=bot case-insensitively", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_STORAGE", " BOT ");

    const config = await loadConfig();

    expect(config.files.uploadStorage).toBe("bot");
    expect(config.files.uploadStorageInvalidValue).toBeNull();
  });

  it("falls back to bot storage and keeps the invalid value for TELEGRAM_UPLOAD_STORAGE", async () => {
    vi.stubEnv("TELEGRAM_UPLOAD_STORAGE", "cloud");

    const config = await loadConfig();

    expect(config.files.uploadStorage).toBe("bot");
    expect(config.files.uploadStorageInvalidValue).toBe("cloud");
  });

  it("uses 30 seconds as default scheduled task poll interval", async () => {
    vi.stubEnv("SCHEDULED_TASK_POLL_INTERVAL_SEC", "");

    const config = await loadConfig();

    expect(config.bot.scheduledTasksPollIntervalSec).toBe(30);
  });

  it("uses 120 minutes as default scheduled task execution timeout", async () => {
    vi.stubEnv("SCHEDULED_TASK_EXECUTION_TIMEOUT_MINUTES", "");

    const config = await loadConfig();

    expect(config.bot.scheduledTaskExecutionTimeoutMinutes).toBe(120);
  });

  it("parses scheduled task execution timeout", async () => {
    vi.stubEnv("SCHEDULED_TASK_EXECUTION_TIMEOUT_MINUTES", "45");

    const config = await loadConfig();

    expect(config.bot.scheduledTaskExecutionTimeoutMinutes).toBe(45);
  });

  it("uses 1000ms as default response stream throttle", async () => {
    vi.stubEnv("RESPONSE_STREAM_THROTTLE_MS", "");

    const config = await loadConfig();

    expect(config.bot.responseStreamThrottleMs).toBe(1000);
  });

  it("keeps open browser roots unset by default", async () => {
    vi.stubEnv("OPEN_BROWSER_ROOTS", "");

    const config = await loadConfig();

    expect(config.bot.openBrowserRoots).toBe("");
  });

  it("reads configured open browser roots", async () => {
    vi.stubEnv("OPEN_BROWSER_ROOTS", "~/projects,/srv/repos");

    const config = await loadConfig();

    expect(config.bot.openBrowserRoots).toBe("~/projects,/srv/repos");
  });

  it("parses additional allowed Telegram user IDs", async () => {
    vi.stubEnv("TELEGRAM_ALLOWED_USER_IDS", "123456789, 7413135543");

    const config = await loadConfig();

    expect(config.telegram.allowedUserIds).toEqual([123456789, 7413135543]);
  });

  it("parses response stream throttle", async () => {
    vi.stubEnv("RESPONSE_STREAM_THROTTLE_MS", "750");

    const config = await loadConfig();

    expect(config.bot.responseStreamThrottleMs).toBe(750);
  });

  it("falls back to default response stream throttle on invalid value", async () => {
    vi.stubEnv("RESPONSE_STREAM_THROTTLE_MS", "zero");

    const config = await loadConfig();

    expect(config.bot.responseStreamThrottleMs).toBe(1000);
  });

  it("uses 128 as default bash tool display length", async () => {
    vi.stubEnv("BASH_TOOL_DISPLAY_MAX_LENGTH", "");

    const config = await loadConfig();

    expect(config.bot.bashToolDisplayMaxLength).toBe(128);
  });

  it("parses bash tool display length", async () => {
    vi.stubEnv("BASH_TOOL_DISPLAY_MAX_LENGTH", "42");

    const config = await loadConfig();

    expect(config.bot.bashToolDisplayMaxLength).toBe(42);
  });

  it("parses scheduled task poll interval", async () => {
    vi.stubEnv("SCHEDULED_TASK_POLL_INTERVAL_SEC", "45");

    const config = await loadConfig();

    expect(config.bot.scheduledTasksPollIntervalSec).toBe(45);
  });

  it("keeps TTS credentials unset when dedicated vars are missing", async () => {
    vi.stubEnv("STT_API_URL", "https://api.openai.com/v1");
    vi.stubEnv("STT_API_KEY", "sk-test-key");
    vi.stubEnv("TTS_API_URL", "");
    vi.stubEnv("TTS_API_KEY", "");
    vi.stubEnv("TTS_VOICE", "");

    const config = await loadConfig();

    expect(config.tts.apiUrl).toBe("");
    expect(config.tts.apiKey).toBe("");
    expect(config.tts.model).toBe("gpt-4o-mini-tts");
    expect(config.tts.voice).toBe("alloy");
  });

  it("defaults the STT model to an id the STT service accepts", async () => {
    // Given: no STT_MODEL override in the environment
    vi.stubEnv("STT_MODEL", "");

    // When: the config is loaded
    const config = await loadConfig();
    const { STT_MODEL_IDS } = await import("../src/stt/model.js");

    // Then: the default model is one of the ids the STT service accepts
    expect(STT_MODEL_IDS).toContain(config.stt.model);
  });

  it("keeps STT note prompt unset by default", async () => {
    vi.stubEnv("STT_NOTE_PROMPT", "");

    const config = await loadConfig();

    expect(config.stt.notePrompt).toBe("");
  });

  it("reads STT note prompt when configured", async () => {
    vi.stubEnv("STT_NOTE_PROMPT", "Infer intended meaning from context.");

    const config = await loadConfig();

    expect(config.stt.notePrompt).toBe("Infer intended meaning from context.");
  });

  it("parses primary Telegram chat ID (including negative supergroup IDs)", async () => {
    vi.stubEnv("TELEGRAM_PRIMARY_CHAT_ID", "-1003651303787");

    const config = await loadConfig();

    expect(config.telegram.primaryChatId).toBe(-1003651303787);
  });

  it("provides sensible defaults for remote server monitoring", async () => {
    vi.stubEnv("SERVER_MONITOR_ENABLED", "");
    vi.stubEnv("SERVER_MONITOR_INTERVAL_MS", "");
    vi.stubEnv("BIOHACKING_SERVER_ID", "");
    vi.stubEnv("BIOHACKING_FAILOVER_SCRIPT_PATH", "");

    const config = await loadConfig();

    expect(config.serverMonitor.enabled).toBe(false);
    expect(config.serverMonitor.intervalMs).toBe(3600000);
    expect(config.serverMonitor.biohackingServerId).toBe("server-her");
    expect(config.serverMonitor.failoverScriptPath).toBe("/usr/local/bin/biohacking-failover.sh");
  });

  it("parses custom server monitoring settings", async () => {
    vi.stubEnv("SERVER_MONITOR_ENABLED", "false");
    vi.stubEnv("SERVER_MONITOR_INTERVAL_MS", "1800000");
    vi.stubEnv("BIOHACKING_SERVER_ID", "custom-her");
    vi.stubEnv("BIOHACKING_FAILOVER_SCRIPT_PATH", "/custom/failover.sh");

    const config = await loadConfig();

    expect(config.serverMonitor.enabled).toBe(false);
    expect(config.serverMonitor.intervalMs).toBe(1800000);
    expect(config.serverMonitor.biohackingServerId).toBe("custom-her");
    expect(config.serverMonitor.failoverScriptPath).toBe("/custom/failover.sh");
  });

  it("parses PDF_MODEL into provider and model ID, keeping slashes in the model ID", async () => {
    vi.stubEnv("PDF_MODEL", "openrouter/vendor/model-x");

    const config = await loadConfig();

    expect(config.pdf.fallbackModel).toEqual({
      providerID: "openrouter",
      modelID: "vendor/model-x",
    });
  });

  it("disables the PDF fallback when PDF_MODEL is empty", async () => {
    vi.stubEnv("PDF_MODEL", "");

    const config = await loadConfig();

    expect(config.pdf.fallbackModel).toBeNull();
  });

  it.each(["no-separator", "/model-only", "provider/", "  "])(
    "disables the PDF fallback when PDF_MODEL is invalid (%j)",
    async (value) => {
      vi.stubEnv("PDF_MODEL", value);

      const config = await loadConfig();

      expect(config.pdf.fallbackModel).toBeNull();
    },
  );
  describe("Google translator mode", () => {
    it("defaults to free mode without a key", async () => {
      vi.stubEnv("GOOGLE_TRANSLATE_MODE", "");
      vi.stubEnv("GOOGLE_TRANSLATE_API_KEY", "");

      const config = await loadConfig();

      expect(config.translator.googleMode).toBe("free");
      expect(config.translator.googleApiKey).toBe("");
    });

    it("loads key mode when the API key is set", async () => {
      vi.stubEnv("GOOGLE_TRANSLATE_MODE", " KEY ");
      vi.stubEnv("GOOGLE_TRANSLATE_API_KEY", "test-google-key");

      const config = await loadConfig();

      expect(config.translator.googleMode).toBe("key");
      expect(config.translator.googleApiKey).toBe("test-google-key");
    });

    it("falls back to free mode for an unknown mode value", async () => {
      vi.stubEnv("GOOGLE_TRANSLATE_MODE", "paid");

      const config = await loadConfig();

      expect(config.translator.googleMode).toBe("free");
    });
  });
});
