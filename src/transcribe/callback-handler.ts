import type { Context } from "grammy";
import { config } from "../config.js";
import { getStoredAgent } from "../agent/manager.js";
import { getStoredModel } from "../model/manager.js";
import { getCurrentVariant } from "../variant/manager.js";
import { createScopeKeyFromParams, SCOPE_CONTEXT } from "../bot/scope.js";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { runOneShotPrompt } from "../opencode/one-shot.js";
import { getTranscript, getTranscriptFilename } from "./token-store.js";
import { TRANSCRIPT_FIX_PROMPT, TRANSCRIPT_SUMMARY_PROMPT, buildTranscriptPrompt } from "./prompts.js";
import { getTranscribeTopic } from "./topic.js";
import { sendTranscriptReply, TRANSCRIBE_CALLBACK_PREFIX } from "./handler.js";

const ACTION = { FIX: "fix", SUMMARY: "sum" } as const;

interface CallbackDeps {
  readonly runOneShot?: (prompt: string, scopeKey: string) => Promise<string>;
}

function getReplyTarget(ctx: Context): { readonly threadId?: number; readonly replyToMessageId?: number } {
  const message = ctx.message ?? ctx.callbackQuery?.message;
  const source = ctx.message ?? ctx.callbackQuery?.message?.reply_to_message ?? message;
  return { threadId: message?.message_thread_id, replyToMessageId: source?.message_id };
}

/** Runs the clean-up or summary prompt for a stored transcript and posts the result. */
export async function handleTranscribeCallback(ctx: Context, deps: CallbackDeps = {}): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(TRANSCRIBE_CALLBACK_PREFIX)) return false;
  const [action, token] = data.slice(TRANSCRIBE_CALLBACK_PREFIX.length).split(":");
  const transcript = token ? getTranscript(token) : null;
  if (transcript === null) {
    await ctx.answerCallbackQuery({ text: t("transcribe.expired"), show_alert: true });
    return true;
  }
  const instruction = action === ACTION.FIX ? TRANSCRIPT_FIX_PROMPT : action === ACTION.SUMMARY ? TRANSCRIPT_SUMMARY_PROMPT : null;
  if (!instruction) {
    await ctx.answerCallbackQuery();
    return true;
  }
  await ctx.answerCallbackQuery({ text: t("transcribe.working") });
  const topic = getTranscribeTopic();
  const scopeKey = topic ? createScopeKeyFromParams({ chatId: topic.chatId, threadId: topic.threadId, context: SCOPE_CONTEXT.GROUP_TOPIC }) : undefined;
  const { threadId, replyToMessageId } = getReplyTarget(ctx);
  const replyParameters = replyToMessageId ? { message_id: replyToMessageId } : undefined;
  const filename = token ? getTranscriptFilename(token) ?? "transcript" : "transcript";
  const prompt = buildTranscriptPrompt(instruction, transcript);
  try {
    const output = await (deps.runOneShot ?? runTranscribeOneShot)(prompt, scopeKey ?? "global");
    const resultText = output.trim();
    if (!resultText) {
      await ctx.reply(t("transcribe.llm_empty"), { message_thread_id: threadId, reply_parameters: replyParameters });
      return true;
    }
    await sendTranscriptReply(ctx, resultText, filename);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "unknown error";
    logger.error("[Transcribe] LLM action failed:", err);
    await ctx.reply(t("transcribe.llm_error", { error: errorMessage }), { message_thread_id: threadId, reply_parameters: replyParameters });
  }
  return true;
}

async function runTranscribeOneShot(prompt: string, scopeKey: string): Promise<string> {
  const model = getStoredModel(scopeKey);
  return runOneShotPrompt({
    scopeKey,
    directory: config.transcribe.directory,
    title: "Transcription",
    prompt,
    selection: { agent: getStoredAgent(scopeKey), providerID: model.providerID, modelID: model.modelID, variant: getCurrentVariant(scopeKey) },
  });
}
