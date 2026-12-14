import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { toDataUri } from "../bot/utils/file-download.js";
import { getModelCapabilities, supportsInput } from "../model/capabilities.js";
import { runOneShotPrompt } from "../opencode/one-shot.js";
import { getClientForScope } from "../server/client-scope.js";
import { logger } from "../utils/logger.js";
import { ARTIFACT_IMAGES_DIR, type BookArtifact } from "./artifacts.js";
import { renderArtifactPage } from "./artifact-render.js";
import type { StoredBookState } from "./progress.js";
import { currentTranslatorModel } from "./translation.js";
import type { BookTranslatorModel } from "./types.js";

/**
 * Wait for one explanation. Same value as the book TTS request timeout (CHAPTER_REQUEST_TIMEOUT_MS, src/book/synthesize.ts),
 * instead of the general 120-minute scheduled-task timeout. pending-user (T14); the live smoke measured the real duration.
 */
export const ARTIFACT_EXPLAIN_TIMEOUT_MS = 300_000;

/**
 * Sentences asked for in one explanation. The explanation goes into a Telegram audio caption (1024 characters, Bot API
 * sendAudio). Measured on the BCG PDF: 702 sentences, mean 160 characters, so 5 sentences are about 800. pending-user (T15).
 */
export const ARTIFACT_EXPLAIN_MAX_SENTENCES = 5;

export interface ArtifactExplanation {
  readonly explanation: string;
  /** True when the model got no page image. */
  readonly textOnly: boolean;
  readonly model: BookTranslatorModel;
  readonly imagePath?: string;
}

/** The translator model when it takes images, else BOOK_FIGURE_MODEL when that one does; null turns the image off. */
async function pickImageModel(scopeKey: string, translator: BookTranslatorModel): Promise<BookTranslatorModel | null> {
  const { client } = await getClientForScope(scopeKey);
  for (const model of [translator, config.pdf.figureModel]) {
    if (model && supportsInput(await getModelCapabilities(model.providerID, model.modelID, client), "image")) return model;
  }
  return null;
}

async function savePageImage(artifact: BookArtifact, book: StoredBookState, bookDir: string): Promise<{ jpeg: Buffer; imagePath: string } | null> {
  try {
    const jpeg = await renderArtifactPage(book.sourcePath, artifact.page);
    const imagePath = path.join(bookDir, ARTIFACT_IMAGES_DIR, `${artifact.id}.jpg`);
    await fs.mkdir(path.dirname(imagePath), { recursive: true });
    await fs.writeFile(imagePath, jpeg);
    return { jpeg, imagePath };
  } catch (error) {
    logger.warn(`[BookArtifact] Page image unavailable, explaining from text: bookId=${book.id} artifact=${artifact.id}`, error);
    return null;
  }
}

function buildPrompt(artifact: BookArtifact, withImage: boolean): string {
  const subject = artifact.kind === "table" ? "table" : "chart or figure";
  return [
    `You explain a ${subject} from a book to a listener of the audiobook.`,
    withImage
      ? `The attached image is the book page. Describe only the ${subject} with the caption "${artifact.caption}".`
      : `No image is available: work only from the text below and say so if it is not enough.`,
    `In plain spoken Russian, without lists or markup, say what it shows and the main idea it conveys.`,
    `Use at most ${ARTIFACT_EXPLAIN_MAX_SENTENCES} sentences. Do not invent values you cannot read.`,
    `Caption: "${artifact.caption}"`,
    `Text from the ${subject}: "${artifact.text}"`,
    `Nearby book text: "${artifact.nearbyText}"`,
  ].join("\n");
}

/** Asks a model to explain one artifact; charts and figures get the page image when a vision model is available. */
export async function explainArtifact(artifact: BookArtifact, book: StoredBookState, bookDir: string): Promise<ArtifactExplanation> {
  const scopeKey = `${book.chatId}:${book.threadId}`;
  const translator = book.translatorModel ?? currentTranslatorModel(scopeKey);
  const imageModel = artifact.kind === "table" ? null : await pickImageModel(scopeKey, translator);
  const image = imageModel ? await savePageImage(artifact, book, bookDir) : null;
  const model = image && imageModel ? imageModel : translator;
  const output = await runOneShotPrompt({
    scopeKey,
    directory: config.transcribe.directory,
    title: "Book artifact explanation",
    prompt: buildPrompt(artifact, image !== null),
    selection: { providerID: model.providerID, modelID: model.modelID },
    timeoutMs: ARTIFACT_EXPLAIN_TIMEOUT_MS,
    ...(image ? { files: [{ uri: toDataUri(image.jpeg, "image/jpeg"), name: `${artifact.id}.jpg` }] } : {}),
  });
  const explanation = output.trim();
  if (!explanation) throw new Error(`Model returned an empty explanation for artifact ${artifact.id}`);
  return { explanation, textOnly: image === null, model, ...(image ? { imagePath: image.imagePath } : {}) };
}
