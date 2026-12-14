import { InputFile, type Context } from "grammy";
import { t } from "../i18n/index.js";
import { logger } from "../utils/logger.js";
import { concatWavToPcm, encodePcmToOgg } from "./audio-join.js";
import { pcmDurationSec } from "./chapter-audio.js";
import { explainArtifact } from "./artifact-explain.js";
import { artifactLabel, readArtifacts, writeArtifacts, type BookArtifact } from "./artifacts.js";
import { getBookDataDir, type StoredBookState } from "./progress.js";
import { synthesizeSubChunk } from "./synthesize.js";
import { BookSynthesisError } from "./synth-validate.js";
import { sendAudioFileWithRetry, truncateCodePoints } from "./text-utils.js";
import { BOOK_AUDIO_SAMPLE_RATE } from "./types.js";

/** Telegram Bot API: a media caption holds at most 1024 characters. */
const TELEGRAM_CAPTION_MAX_CHARS = 1024;

type ArtifactApi = Pick<Context["api"], "sendMessage" | "sendAudio">;

function caption(artifact: BookArtifact, explanation: string): string {
  const parts = [artifactLabel(artifact), ...(artifact.textOnly ? [t("book.artifact.text_only")] : []), explanation];
  return truncateCodePoints(parts.join("\n\n"), TELEGRAM_CAPTION_MAX_CHARS, "…");
}

async function voiceArtifact(api: ArtifactApi, book: StoredBookState, artifact: BookArtifact, explanation: string, signal: AbortSignal): Promise<void> {
  const { wav } = await synthesizeSubChunk(explanation, {
    model: book.voice?.model ?? "gemini-3.8-flash-tts",
    voice: book.voice?.voice ?? "Kore",
    signal,
    keyId: book.geminiKeyId,
  });
  const pcm = concatWavToPcm([wav], 0);
  const ogg = await encodePcmToOgg(pcm, BOOK_AUDIO_SAMPLE_RATE);
  const label = artifactLabel(artifact);
  await sendAudioFileWithRetry(api as Context["api"], book.chatId, new InputFile(ogg, `${artifact.id}.ogg`), {
    message_thread_id: book.threadId,
    title: truncateCodePoints(label, 64),
    performer: truncateCodePoints(book.title, 64),
    caption: caption(artifact, explanation),
    duration: Math.round(pcmDurationSec(pcm)),
  });
}

/**
 * Sends the artifact explanations of a book as a separate group after its albums: a header, then one voiced
 * explanation per artifact labelled with chapter and page. Each artifact's status is saved after every step, so a
 * resume neither asks the model again for an explained artifact nor resends a delivered one. No artifacts, no group.
 */
export async function deliverArtifactGroup(api: ArtifactApi, book: StoredBookState, signal: AbortSignal): Promise<void> {
  const bookDir = getBookDataDir(book.id);
  const artifacts = await readArtifacts(bookDir);
  if (!artifacts.some((artifact) => artifact.status !== "delivered")) return;
  if (!artifacts.some((artifact) => artifact.status === "delivered")) {
    await api.sendMessage(book.chatId, t("book.artifact.group_title", { title: book.title, count: artifacts.length }), {
      message_thread_id: book.threadId,
    });
  }
  for (const [index, current] of artifacts.entries()) {
    if (current.status === "delivered") continue;
    if (signal.aborted) throw new BookSynthesisError("Synthesis aborted", "ABORTED");
    let artifact = current;
    if (artifact.status === "pending" || !artifact.explanation) {
      const result = await explainArtifact(artifact, book, bookDir);
      artifact = { ...artifact, status: "explained", ...result };
      artifacts[index] = artifact;
      await writeArtifacts(bookDir, artifacts);
    }
    await voiceArtifact(api, book, artifact, artifact.explanation ?? "", signal);
    artifacts[index] = { ...artifact, status: "delivered" };
    await writeArtifacts(bookDir, artifacts);
    logger.info(`[BookArtifact] Delivered bookId=${book.id} artifact=${artifact.id} textOnly=${artifact.textOnly === true}`);
  }
}
