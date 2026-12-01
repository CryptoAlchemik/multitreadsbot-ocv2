import { describe, expect, it, vi } from "vitest";
import { InputFile } from "grammy";
import { GrammyError } from "grammy";
import { TtsProviderError } from "../../../src/tts/client.js";
import * as geminiPool from "../../../src/tts/gemini-pool.js";
import {
  describeTtsFailure,
  sendTtsResponseForSession,
  deliverSpeech,
  speakTextForSession,
  splitTextForTts,
} from "../../../src/bot/utils/send-tts-response.js";
import { t } from "../../../src/i18n/index.js";

const ttsProvider = vi.hoisted(() => ({ current: "openai" as "openai" | "gemini" }));

vi.mock("../../../src/tts/selection.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../src/tts/selection.js")>(),
  getEffectiveTtsProvider: () => ttsProvider.current,
}));


vi.mock("../../../src/utils/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe("bot/utils/send-tts-response", () => {
  it("does not fallback to sendAudio after sendVoice rejects ambiguously", async () => {
    const sendAudio = vi.fn();
    const sendVoice = vi.fn().mockRejectedValue(new Error("Telegram unavailable"));
    await expect(deliverSpeech(
      { sendAudio, sendVoice, sendMessage: vi.fn() },
      "session-1",
      123,
      null,
      { buffer: Buffer.from("ogg"), filename: "reply.ogg", mimeType: "audio/ogg" },
    )).rejects.toThrow("Telegram unavailable");
    expect(sendAudio).not.toHaveBeenCalled();
  });

  it("falls back to sendAudio only after Telegram explicitly rejects voice messages", async () => {
    const sendAudio = vi.fn().mockResolvedValue({ message_id: 83 });
    const sendVoice = vi.fn().mockRejectedValue(new GrammyError("sendVoice", { error_code: 400, description: "VOICE_MESSAGES_FORBIDDEN" }, "sendVoice"));
    await expect(deliverSpeech(
      { sendAudio, sendVoice, sendMessage: vi.fn() },
      "session-1",
      123,
      null,
      { buffer: Buffer.from("ogg"), filename: "reply.ogg", mimeType: "audio/ogg" },
    )).resolves.toBe(83);
    expect(sendAudio).toHaveBeenCalledOnce();
  });

  it("retries the same sendVoice on a 429 and never switches media method", async () => {
    const sendAudio = vi.fn();
    const sendVoice = vi.fn()
      .mockRejectedValueOnce({ parameters: { retry_after: 0.001 } })
      .mockResolvedValueOnce({ message_id: 82 });
    await expect(deliverSpeech(
      { sendAudio, sendVoice, sendMessage: vi.fn() },
      "session-1",
      123,
      null,
      { buffer: Buffer.from("ogg"), filename: "reply.ogg", mimeType: "audio/ogg" },
    )).resolves.toBe(82);
    expect(sendVoice).toHaveBeenCalledTimes(2);
    expect(sendAudio).not.toHaveBeenCalled();
  });

  it("retries the same sendVoice after an ambiguous response within the bounded retry limit", async () => {
    const sendAudio = vi.fn();
    const sendVoice = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce({ message_id: 84 });
    await expect(deliverSpeech(
      { sendAudio, sendVoice, sendMessage: vi.fn() },
      "session-1",
      123,
      null,
      { buffer: Buffer.from("ogg"), filename: "reply.ogg", mimeType: "audio/ogg" },
    )).resolves.toBe(84);
    expect(sendVoice).toHaveBeenCalledTimes(2);
    expect(sendAudio).not.toHaveBeenCalled();
  });

  it("stops retrying ambiguous sendVoice outcomes at the shared finite limit", async () => {
    const sendAudio = vi.fn();
    const sendVoice = vi.fn().mockRejectedValue(new Error("response lost"));
    await expect(deliverSpeech(
      { sendAudio, sendVoice, sendMessage: vi.fn() },
      "session-1",
      123,
      null,
      { buffer: Buffer.from("ogg"), filename: "reply.ogg", mimeType: "audio/ogg" },
    )).rejects.toThrow("response lost");
    expect(sendVoice).toHaveBeenCalledTimes(4);
    expect(sendAudio).not.toHaveBeenCalled();
  });

  it("passes audio callbacks and durable checkpointing into the standard sender", async () => {
    const onAudioMessage = vi.fn().mockResolvedValue(undefined);
    const durableRecord = vi.fn().mockResolvedValue(undefined);
    await expect(sendTtsResponseForSession({
      api: { sendAudio: vi.fn().mockResolvedValue({ message_id: 81 }), sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      actorId: 77,
      text: "Durable audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({ buffer: Buffer.from("mp3"), filename: "reply.mp3", mimeType: "audio/mpeg" }),
      onAudioMessage,
      durableDelivery: true,
      durableRecord,
    })).resolves.toBe(true);
    expect(onAudioMessage).toHaveBeenCalledWith(81);
    expect(durableRecord).toHaveBeenCalledWith(81);
  });

  it("passes durable checkpointing through the Gemini orchestrator into the real send", async () => {
    ttsProvider.current = "gemini";
    vi.spyOn(geminiPool, "resolveTtsKeyLease").mockResolvedValue({
      ok: true,
      keyId: "key-1",
      apiKey: "secret-gemini-key",
      isPrimary: true,
      label: "Primary key",
    });
    const onAudioMessage = vi.fn().mockResolvedValue(undefined);
    const durableRecord = vi.fn().mockResolvedValue(undefined);
    try {
      await expect(sendTtsResponseForSession({
        api: { sendAudio: vi.fn().mockResolvedValue({ message_id: 91 }), sendMessage: vi.fn() },
        sessionRoute: { serverId: "default", sessionId: "session-1" },
        chatId: 123,
        threadId: null,
        actorId: 77,
        text: "Gemini durable audio",
        consumeResponseMode: () => "text_and_tts",
        isTtsConfigured: () => true,
        synthesizeSpeech: vi.fn().mockResolvedValue({ buffer: Buffer.from("mp3"), filename: "reply.mp3", mimeType: "audio/mpeg" }),
        convertAudio: (async (buffer: Buffer, mimeType: string) => ({ buffer, filename: "reply.mp3", mimeType })) as never,
        onAudioMessage,
        durableDelivery: true,
        durableRecord,
      })).resolves.toBe(true);
      expect(onAudioMessage).toHaveBeenCalledWith(91);
      expect(durableRecord).toHaveBeenCalledWith(91);
    } finally {
      ttsProvider.current = "openai";
    }
  });

  it("sanitizes Markdown before automatic response synthesis", async () => {
    const synthesizeSpeech = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "reply.mp3",
      mimeType: "audio/mpeg",
    });
    await sendTtsResponseForSession({
      api: { sendAudio: vi.fn(), sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "**Hello** [there](https://example.com)",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech,
    });
    expect(synthesizeSpeech).toHaveBeenCalledWith("Hello there");
  });

  it("sends audio when the session response mode requires TTS", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 501 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(true);
    expect(synthesizeSpeechMock).toHaveBeenCalledWith("Hello from audio");
    expect(sendAudioMock).toHaveBeenCalledTimes(1);
    const [chatId, inputFile, options] = sendAudioMock.mock.calls[0];
    expect(chatId).toBe(123);
    expect(inputFile).toBeInstanceOf(InputFile);
    expect(options).toEqual({ message_thread_id: 55 });
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("skips audio when the session response mode is text only", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue(undefined);
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn();

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from text",
      consumeResponseMode: () => "text_only",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(false);
    expect(synthesizeSpeechMock).not.toHaveBeenCalled();
    expect(sendAudioMock).not.toHaveBeenCalled();
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("skips audio when TTS is not configured", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue(undefined);
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn();

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => false,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(false);
    expect(synthesizeSpeechMock).not.toHaveBeenCalled();
    expect(sendAudioMock).not.toHaveBeenCalled();
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("sends a user-facing error when audio generation fails", async () => {
    const sendAudioMock = vi.fn().mockRejectedValue(new Error("tts failed"));
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(false);
    expect(sendMessageMock).toHaveBeenCalledWith(
      123,
      t("tts.failed.reason", { reason: "tts failed" }),
      {
        message_thread_id: 55,
      },
    );
  });

  it("includes the provider reason and an access hint for HTTP 403", async () => {
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi
      .fn()
      .mockRejectedValue(
        new TtsProviderError(
          "Gemini TTS API returned HTTP 403: Your project has been denied access.",
          403,
          "Your project has been denied access. Please contact support.",
        ),
      );

    const result = await sendTtsResponseForSession({
      api: { sendAudio: vi.fn(), sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(false);
    const message = sendMessageMock.mock.calls[0][1] as string;
    expect(message).toContain("HTTP 403");
    expect(message).toContain("Your project has been denied access");
    expect(message).toContain(t("tts.failed.hint_auth"));
  });

  it("redacts API keys and shows a timeout reason", () => {
    const leaked = describeTtsFailure(
      new TtsProviderError("x", 400, "bad key AIzaSyA1234567890abcdefghijklmnopqrstuv"),
    );
    expect(leaked).not.toContain("AIzaSy");
    expect(leaked).toContain("[redacted]");

    expect(describeTtsFailure(new Error("TTS request timed out after 120000ms"))).toContain(
      t("tts.failed.timeout"),
    );
    expect(describeTtsFailure("boom")).toBe(t("tts.failed"));
  });

  it("explains an unreachable service and unknown errors instead of a bare failure", () => {
    const refused = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5005"), {
        code: "ECONNREFUSED",
      }),
    });
    const unreachable = describeTtsFailure(refused);
    expect(unreachable).toContain(t("tts.failed.unreachable"));
    expect(unreachable).toContain("ECONNREFUSED");

    const unknown = describeTtsFailure(new Error("Piper service did not become ready within 30s"));
    expect(unknown).toContain("did not become ready");
  });

  it("retries audio send when Telegram returns retry_after", async () => {
    vi.useFakeTimers();

    let attempts = 0;
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const sendAudioMock = vi.fn().mockImplementation(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw { parameters: { retry_after: 2 } };
      }
      return { message_id: 502 };
    });
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });

    const resultPromise = sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    await vi.advanceTimersByTimeAsync(2100);
    await expect(resultPromise).resolves.toBe(true);
    expect(sendAudioMock).toHaveBeenCalledTimes(2);
    expect(sendMessageMock).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it("uses the complete remote session route for TTS response-mode lookup", async () => {
    const sessionRoute = { serverId: "remote-primary", sessionId: "session-1" };
    const consumeResponseMode = vi.fn(() => "text_and_tts" as const);
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 503 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute,
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode,
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(true);
    expect(consumeResponseMode).toHaveBeenCalledWith(sessionRoute);
    expect(sendAudioMock).toHaveBeenCalledOnce();
  });

  it("converts the synthesized audio to the configured format before sending", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 504 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("wav"),
      filename: "assistant-reply.wav",
      mimeType: "audio/wav",
    });
    const convertAudioMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("m4a"),
      filename: "assistant-reply.m4a",
      mimeType: "audio/mp4",
    });

    await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
      audioFormat: "m4a",
      convertAudio: convertAudioMock,
    });

    expect(convertAudioMock).toHaveBeenCalledWith(Buffer.from("wav"), "audio/wav", "m4a");
    const [, inputFile] = sendAudioMock.mock.calls[0];
    expect(inputFile.filename).toBe("assistant-reply.m4a");
  });

  it("sends the original audio when conversion fails", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 505 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const original = {
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    };

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue(original),
      audioFormat: "ogg",
      convertAudio: vi.fn().mockRejectedValue(new Error("ffmpeg exited with code 1")),
    });

    expect(result).toBe(true);
    const [, inputFile] = sendAudioMock.mock.calls[0];
    expect(inputFile.filename).toBe("assistant-reply.mp3");
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("sends ogg audio as a voice message when the api supports sendVoice", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 506 });
    const sendVoiceMock = vi.fn().mockResolvedValue({ message_id: 507 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendVoice: sendVoiceMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({
        buffer: Buffer.from("wav"),
        filename: "assistant-reply.wav",
        mimeType: "audio/wav",
      }),
      audioFormat: "ogg",
      convertAudio: vi.fn().mockResolvedValue({
        buffer: Buffer.from("OggS"),
        filename: "assistant-reply.ogg",
        mimeType: "audio/ogg",
      }),
    });

    expect(result).toBe(true);
    expect(sendAudioMock).not.toHaveBeenCalled();
    expect(sendVoiceMock).toHaveBeenCalledTimes(1);
    const [chatId, inputFile, options] = sendVoiceMock.mock.calls[0];
    expect(chatId).toBe(123);
    expect(inputFile.filename).toBe("assistant-reply.ogg");
    expect(options).toEqual({ message_thread_id: 55 });
  });

  it("falls back to sendAudio for ogg when the api has no sendVoice", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 508 });
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);

    await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({
        buffer: Buffer.from("mp3"),
        filename: "assistant-reply.mp3",
        mimeType: "audio/mpeg",
      }),
      audioFormat: "ogg",
      convertAudio: vi.fn().mockResolvedValue({
        buffer: Buffer.from("OggS"),
        filename: "assistant-reply.ogg",
        mimeType: "audio/ogg",
      }),
    });

    expect(sendAudioMock).toHaveBeenCalledOnce();
  });

  it("falls back once to sendAudio with the same buffer when sendVoice fails", async () => {
    const sendAudioMock = vi.fn().mockResolvedValue({ message_id: 509 });
    const sendVoiceMock = vi.fn().mockRejectedValue(new GrammyError("sendVoice", { error_code: 400, description: "VOICE_MESSAGES_FORBIDDEN" }, "sendVoice"));
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);
    const oggBuffer = Buffer.from("OggS");

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendVoice: sendVoiceMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: 55,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({
        buffer: Buffer.from("wav"),
        filename: "assistant-reply.wav",
        mimeType: "audio/wav",
      }),
      audioFormat: "ogg",
      convertAudio: vi.fn().mockResolvedValue({
        buffer: oggBuffer,
        filename: "assistant-reply.ogg",
        mimeType: "audio/ogg",
      }),
    });

    expect(result).toBe(true);
    expect(sendVoiceMock).toHaveBeenCalledTimes(1);
    expect(sendAudioMock).toHaveBeenCalledTimes(1);
    const [chatId, inputFile, options] = sendAudioMock.mock.calls[0];
    expect(chatId).toBe(123);
    expect(inputFile).toBeInstanceOf(InputFile);
    expect(inputFile.filename).toBe("assistant-reply.ogg");
    expect(options).toEqual({ message_thread_id: 55 });
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("reports explicit speech as unconfirmed when Telegram omits the message ID", async () => {
    const sendAudio = vi.fn().mockResolvedValue(undefined);
    const result = await speakTextForSession({
      api: { sendAudio, sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Speak this",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({ buffer: Buffer.from("mp3"), filename: "reply.mp3", mimeType: "audio/mpeg" }),
    });

    expect(result).toBe(false);
    expect(sendAudio).toHaveBeenCalledOnce();
  });

  it("does not checkpoint an unconfirmed durable audio send", async () => {
    const durableRecord = vi.fn();
    const onAudioMessage = vi.fn();
    const sent = await sendTtsResponseForSession({
      api: { sendAudio: vi.fn().mockResolvedValue({}), sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      actorId: 77,
      text: "Durable audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({ buffer: Buffer.from("mp3"), filename: "reply.mp3", mimeType: "audio/mpeg" }),
      durableDelivery: true,
      durableRecord,
      onAudioMessage,
    });
    expect(sent).toBe(false);
    expect(durableRecord).not.toHaveBeenCalled();
    expect(onAudioMessage).not.toHaveBeenCalled();
  });

  it("keeps optional TTS send failures out of durable text completion", async () => {
    await expect(sendTtsResponseForSession({
      api: {
        sendAudio: vi.fn().mockRejectedValue(new Error("audio unavailable")),
        sendMessage: vi.fn(),
      },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Durable text already delivered",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({ buffer: Buffer.from("mp3"), filename: "reply.mp3", mimeType: "audio/mpeg" }),
      durableDelivery: true,
      durableRecord: vi.fn(),
    })).resolves.toBe(false);
  });

  it("reports a failure when both sendVoice and the sendAudio fallback fail", async () => {
    const sendAudioMock = vi.fn().mockRejectedValue(new GrammyError("sendAudio", { error_code: 400, description: "AUDIO_FORBIDDEN" }, "sendAudio"));
    const sendVoiceMock = vi.fn().mockRejectedValue(new GrammyError("sendVoice", { error_code: 400, description: "VOICE_MESSAGES_FORBIDDEN" }, "sendVoice"));
    const sendMessageMock = vi.fn().mockResolvedValue(undefined);

    const result = await sendTtsResponseForSession({
      api: { sendAudio: sendAudioMock, sendVoice: sendVoiceMock, sendMessage: sendMessageMock },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "Hello from audio",
      consumeResponseMode: () => "text_and_tts",
      isTtsConfigured: () => true,
      synthesizeSpeech: vi.fn().mockResolvedValue({
        buffer: Buffer.from("OggS"),
        filename: "assistant-reply.ogg",
        mimeType: "audio/ogg",
      }),
    });

    expect(result).toBe(false);
    expect(sendVoiceMock).toHaveBeenCalledTimes(1);
    expect(sendAudioMock).toHaveBeenCalledTimes(1);
    expect(sendMessageMock).toHaveBeenCalledWith(123, expect.stringContaining("AUDIO_FORBIDDEN"), {});
  });
});

describe("bot/utils/send-tts-response speakTextForSession", () => {
  it("sanitizes Markdown before explicit speech synthesis", async () => {
    const synthesizeSpeech = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "reply.mp3",
      mimeType: "audio/mpeg",
    });
    await speakTextForSession({
      api: { sendAudio: vi.fn(), sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "**Hello** [there](https://example.com)",
      isTtsConfigured: () => true,
      synthesizeSpeech,
    });
    expect(synthesizeSpeech).toHaveBeenCalledWith("Hello there");
  });

  it("skips synthesis when explicit speech text sanitizes to empty", async () => {
    const synthesizeSpeech = vi.fn();
    const result = await speakTextForSession({
      api: { sendAudio: vi.fn(), sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: "# \n---\n***",
      isTtsConfigured: () => true,
      synthesizeSpeech,
    });
    expect(result).toBe(false);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("splits long text into several audio messages", async () => {
    const sendAudioMock = vi.fn().mockImplementation(async () => ({ message_id: 600 + sendAudioMock.mock.calls.length }));
    const synthesizeSpeechMock = vi.fn().mockResolvedValue({
      buffer: Buffer.from("mp3"),
      filename: "assistant-reply.mp3",
      mimeType: "audio/mpeg",
    });
    const paragraph = "Sentence one. ".repeat(200).trim();

    const result = await speakTextForSession({
      api: { sendAudio: sendAudioMock, sendMessage: vi.fn() },
      sessionRoute: { serverId: "default", sessionId: "session-1" },
      chatId: 123,
      threadId: null,
      text: `${paragraph}\n\n${paragraph}`,
      isTtsConfigured: () => true,
      synthesizeSpeech: synthesizeSpeechMock,
    });

    expect(result).toBe(true);
    expect(synthesizeSpeechMock.mock.calls.length).toBeGreaterThan(1);
    for (const [chunk] of synthesizeSpeechMock.mock.calls) {
      expect(chunk.length).toBeLessThanOrEqual(1000);
    }
    expect(sendAudioMock).toHaveBeenCalledTimes(synthesizeSpeechMock.mock.calls.length);
  });

  it("splitTextForTts keeps short text intact and cuts oversized words", () => {
    expect(splitTextForTts("short text", 100)).toEqual(["short text"]);
    expect(splitTextForTts("   ", 100)).toEqual([]);
    expect(splitTextForTts("a".repeat(250), 100).map((chunk) => chunk.length)).toEqual([
      100, 100, 50,
    ]);
  });
});
