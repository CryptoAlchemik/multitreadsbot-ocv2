import { createHash } from "node:crypto";
import { getStoredModel } from "../model/manager.js";
import { getClientForScope } from "../server/client-scope.js";
import { translateWithGoogle } from "./translate-google.js";
import type { BookTranslatorModel, BookTranslatorProvider } from "./types.js";

export const BOOK_TRANSLATION_LANGUAGE = "ru" as const;

export function currentTranslatorModel(scopeKey: string): BookTranslatorModel {
  const model = getStoredModel(scopeKey);
  return { providerID: model.providerID, modelID: model.modelID };
}

export async function translateBookChunk(
  sourceText: string,
  translator: BookTranslatorModel,
  scopeKey: string,
  provider: BookTranslatorProvider = "model",
): Promise<string> {
  if (provider === "google") return translateWithGoogle(sourceText);
  const { client } = await getClientForScope(scopeKey);
  // generate.text is an experimental endpoint (POST /api/experimental/generate); it creates no session.
  const { text } = await client.generate.text({
    prompt: `Translate the following book text into Russian. Preserve meaning and structure. Return only the translated text.\n\n${sourceText}`,
    model: { id: translator.modelID, providerID: translator.providerID },
  });
  const translated = text.trim();
  if (!translated) throw new Error("Translator returned empty text");
  return translated;
}

export function translationSourceHash(sourceText: string): string {
  return createHash("sha256").update(sourceText).digest("hex");
}

export function translationCacheIdentity(
  sourceText: string,
  translator: BookTranslatorModel,
  language: string = BOOK_TRANSLATION_LANGUAGE,
  provider: BookTranslatorProvider = "model",
): string {
  // The model identity stays byte-identical to the pre-provider formula so cached model translations remain valid.
  const parts = [translationSourceHash(sourceText), translator.providerID, translator.modelID, language];
  return createHash("sha256")
    .update(JSON.stringify(provider === "google" ? [...parts, provider] : parts))
    .digest("hex");
}

export function translatedSynthesisCacheIdentity(
  translatedText: string,
  ttsModel: string,
  voice: string,
): string {
  return createHash("sha256").update(JSON.stringify([translationSourceHash(translatedText), ttsModel, voice])).digest("hex");
}

export function translatedChapterCacheIdentity(
  sourceText: string,
  translatedText: string,
  translator: BookTranslatorModel,
  ttsModel: string,
  voice: string,
  provider: BookTranslatorProvider = "model",
): string {
  return createHash("sha256").update(JSON.stringify([
    translationCacheIdentity(sourceText, translator, BOOK_TRANSLATION_LANGUAGE, provider),
    translationSourceHash(translatedText),
    ttsModel,
    voice,
  ])).digest("hex");
}

export async function translatedSubChunks(
  sourceChunks: readonly string[],
  translator: BookTranslatorModel,
  scopeKey: string,
  options: {
    readonly cached?: Readonly<Record<number, string>>;
    readonly cacheIdentities?: Readonly<Record<number, string>>;
    readonly onTranslated?: (index: number, translatedText: string, identity: string) => void;
    readonly provider?: BookTranslatorProvider;
  } = {},
): Promise<{ readonly texts: readonly string[]; readonly translated: Readonly<Record<number, string>>; readonly identities: Readonly<Record<number, string>> }> {
  const translated: Record<number, string> = {};
  const identities: Record<number, string> = {};
  for (const [index, sourceChunk] of sourceChunks.entries()) {
    const identity = translationCacheIdentity(sourceChunk, translator, BOOK_TRANSLATION_LANGUAGE, options.provider);
    const cached = options.cached?.[index];
    if (cached && options.cacheIdentities?.[index] === identity) {
      translated[index] = cached;
      identities[index] = identity;
      continue;
    }
    translated[index] = await translateBookChunk(sourceChunk, translator, scopeKey, options.provider);
    identities[index] = identity;
    options.onTranslated?.(index, translated[index], identity);
  }
  const texts = sourceChunks.map((_source, index) => translated[index] ?? "");
  return { texts, translated, identities };
}
