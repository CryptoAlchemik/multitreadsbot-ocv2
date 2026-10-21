import { CommandContext, Context, InlineKeyboard } from "grammy";
import { isTtsConfigured } from "../../tts/client.js";
import {
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  getEffectiveGeminiModel,
  getEffectiveGeminiVoice,
  getEffectivePiperVoice,
  getEffectiveTtsProvider,
  isProviderConfigured,
  listPiperVoices,
} from "../../tts/selection.js";
import {
  TTS_PROVIDER_IDS,
  isTtsEnabled,
  setTtsEnabled,
  updateTtsSelection,
  type TtsProviderId,
} from "../../settings/manager.js";
import { t } from "../../i18n/index.js";
import { getThreadSendOptions } from "../scope.js";

const CALLBACK_PREFIX = "ttscfg:";
const VOICES_PER_ROW = 2;

interface Card {
  text: string;
  keyboard: InlineKeyboard;
}

async function getVoiceOptions(provider: TtsProviderId): Promise<string[]> {
  if (provider === "piper") {
    return listPiperVoices();
  }

  return provider === "gemini" ? [...GEMINI_TTS_VOICES] : [];
}

function getCurrentVoice(provider: TtsProviderId): string | undefined {
  if (provider === "piper") {
    return getEffectivePiperVoice();
  }

  return provider === "gemini" ? getEffectiveGeminiVoice() : undefined;
}

function mark(label: string, selected: boolean): string {
  return selected ? `✅ ${label}` : label;
}

async function buildCard(): Promise<Card> {
  const provider = getEffectiveTtsProvider();
  const enabled = isTtsEnabled();
  const voice = getCurrentVoice(provider);

  const lines = [
    t("tts.card.title"),
    t("tts.card.status", { status: enabled ? t("tts.card.on") : t("tts.card.off") }),
    t("tts.card.provider", { provider: t(`tts.provider.${provider}`) }),
  ];
  if (provider === "gemini") {
    lines.push(t("tts.card.model", { model: getEffectiveGeminiModel() }));
  }
  if (voice) {
    lines.push(t("tts.card.voice", { voice }));
  }
  if (!isTtsConfigured()) {
    lines.push("", t("tts.not_configured"));
  }

  const keyboard = new InlineKeyboard().text(
    enabled ? t("tts.card.button.turn_off") : t("tts.card.button.turn_on"),
    `${CALLBACK_PREFIX}toggle`,
  );

  const providers = TTS_PROVIDER_IDS.filter((id) => isProviderConfigured(id));
  if (providers.length > 1) {
    keyboard.row();
    for (const id of providers) {
      keyboard.text(mark(t(`tts.provider.${id}`), id === provider), `${CALLBACK_PREFIX}p:${id}`);
    }
  }

  if (provider === "gemini") {
    const current = getEffectiveGeminiModel();
    GEMINI_TTS_MODELS.forEach((model, index) => {
      keyboard.row().text(mark(model, model === current), `${CALLBACK_PREFIX}m:${index}`);
    });
  }

  const voices = await getVoiceOptions(provider);
  voices.forEach((name, index) => {
    if (index % VOICES_PER_ROW === 0) {
      keyboard.row();
    }
    keyboard.text(mark(name, name === voice), `${CALLBACK_PREFIX}v:${index}`);
  });

  return { text: lines.join("\n"), keyboard };
}

export async function ttsCommand(ctx: CommandContext<Context>): Promise<void> {
  const card = await buildCard();

  if (!ctx.chat) {
    await ctx.reply(card.text, { reply_markup: card.keyboard });
    return;
  }

  await ctx.api.sendMessage(ctx.chat.id, card.text, {
    ...getThreadSendOptions(ctx.message?.message_thread_id ?? null),
    reply_markup: card.keyboard,
  });
}

async function applyAction(action: string): Promise<string | null> {
  if (action === "toggle") {
    const enabled = !isTtsEnabled();
    if (enabled && !isTtsConfigured()) {
      return t("tts.not_configured");
    }

    setTtsEnabled(enabled);
    return enabled ? t("tts.enabled") : t("tts.disabled");
  }

  const [kind, value] = action.split(":", 2);
  if (kind === "p") {
    const provider = TTS_PROVIDER_IDS.find((id) => id === value);
    if (!provider || !isProviderConfigured(provider)) {
      return null;
    }

    updateTtsSelection({ provider });
    return t("tts.card.provider_changed", { provider: t(`tts.provider.${provider}`) });
  }

  const index = Number(value);
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }

  if (kind === "m") {
    const model = GEMINI_TTS_MODELS[index];
    if (!model) {
      return null;
    }

    updateTtsSelection({ geminiModel: model });
    return t("tts.card.model_changed", { model });
  }

  if (kind === "v") {
    const provider = getEffectiveTtsProvider();
    const voice = (await getVoiceOptions(provider))[index];
    if (!voice) {
      return null;
    }

    updateTtsSelection(provider === "piper" ? { piperVoice: voice } : { geminiVoice: voice });
    return t("tts.card.voice_changed", { voice });
  }

  return null;
}

export async function handleTtsConfigCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  const answer = await applyAction(data.slice(CALLBACK_PREFIX.length));
  await ctx.answerCallbackQuery({ text: answer ?? t("tts.card.unknown_action") });

  if (answer) {
    const card = await buildCard();
    await ctx.editMessageText(card.text, { reply_markup: card.keyboard }).catch(() => undefined);
  }

  return true;
}
