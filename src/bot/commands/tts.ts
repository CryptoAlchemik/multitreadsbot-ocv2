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
  getGlobalTtsGeminiKeyId,
  setGlobalTtsGeminiKeyId,
  type TtsProviderId,
} from "../../settings/manager.js";
import { t } from "../../i18n/index.js";
import { getThreadSendOptions } from "../scope.js";
import { loadCatalogForConfig, keyStore } from "../../book/key-gate.js";
import type { KeyAvailability } from "../../book/key-cooldown-store.js";
import { formatKeyRowLabel } from "../../tts/gemini-pool.js";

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
    const catalog = await loadCatalogForConfig().catch(() => undefined);
    const selectedId = getGlobalTtsGeminiKeyId();
    const active = catalog?.entries.find((e) =>
      selectedId !== undefined ? e.id === selectedId : e.isPrimary,
    );
    const keyLabel = active ? active.label : t("book.key.primary_label");
    lines.push(t("tts.card.gemini_key", { key: keyLabel }));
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
    keyboard.row().text(t("tts.card.button.choose_key"), `${CALLBACK_PREFIX}gk:menu`);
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

async function buildGeminiKeyCard(): Promise<Card> {
  const catalog = await loadCatalogForConfig().catch(() => undefined);
  const store = keyStore();
  const selectedId = getGlobalTtsGeminiKeyId();
  const keyboard = new InlineKeyboard();
  const now = Date.now();

  for (const entry of catalog?.entries ?? []) {
    const availability = await store
      .getAvailability(entry.id, now)
      .catch((): KeyAvailability => ({ available: true }));
    const cooling = !availability.available ? availability.record : undefined;
    const isSelected = selectedId !== undefined ? entry.id === selectedId : entry.isPrimary;
    const label = formatKeyRowLabel(entry.label, isSelected, cooling);
    keyboard.text(label, `${CALLBACK_PREFIX}gk:set:${entry.id}`).row();
  }

  keyboard.text(t("book.button.back"), `${CALLBACK_PREFIX}gk:back`);
  return { text: t("book.key.menu_header"), keyboard };
}

export async function handleTtsConfigCallback(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data?.startsWith(CALLBACK_PREFIX)) {
    return false;
  }

  const action = data.slice(CALLBACK_PREFIX.length);
  if (action === "gk:menu") {
    const keyCard = await buildGeminiKeyCard();
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(keyCard.text, { reply_markup: keyCard.keyboard }).catch(() => undefined);
    return true;
  }
  if (action === "gk:back") {
    const card = await buildCard();
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(card.text, { reply_markup: card.keyboard }).catch(() => undefined);
    return true;
  }
  if (action.startsWith("gk:set:")) {
    const keyId = action.slice("gk:set:".length);
    const catalog = await loadCatalogForConfig().catch(() => undefined);
    const entry = catalog?.entries.find((candidate) => candidate.id === keyId);
    if (!entry) {
      await ctx.answerCallbackQuery({ text: t("tts.key.missing"), show_alert: true });
      return true;
    }
    await setGlobalTtsGeminiKeyId(keyId);
    await ctx.answerCallbackQuery({ text: t("tts.key.selected", { name: entry.label }) });
    const keyCard = await buildGeminiKeyCard();
    await ctx.editMessageText(keyCard.text, { reply_markup: keyCard.keyboard }).catch(() => undefined);
    return true;
  }

  const answer = await applyAction(action);
  await ctx.answerCallbackQuery({ text: answer ?? t("tts.card.unknown_action") });

  if (answer) {
    const card = await buildCard();
    await ctx.editMessageText(card.text, { reply_markup: card.keyboard }).catch(() => undefined);
  }

  return true;
}
