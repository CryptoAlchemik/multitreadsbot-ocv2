import fs from "node:fs";
import path from "node:path";
import { t } from "../i18n/index.js";
import type { BookTranslatorModel, FigureBlock } from "./types.js";

/** A chart, figure or table cut out of a PDF narration, explained and voiced in a separate group at the end of the book. */
export interface BookArtifact {
  /** `f<page>-<index on page>` from the PDF parser. */
  readonly id: string;
  /** Null when the page matches no chapter text; the label then shows the page only. */
  readonly chapterIndex: number | null;
  readonly chapterTitle: string | null;
  /** 1-based PDF page. */
  readonly page: number;
  readonly kind: FigureBlock["kind"];
  readonly caption: string;
  readonly text: string;
  readonly nearbyText: string;
  readonly imagePath?: string;
  readonly status: "pending" | "explained" | "delivered";
  readonly explanation?: string;
  /** True when the model saw no page image. */
  readonly textOnly?: boolean;
  readonly model?: BookTranslatorModel;
}

export const ARTIFACTS_FILE = "artifacts.json";
/** Page images of the artifacts, kept with the artifacts file until the end group is delivered. */
export const ARTIFACT_IMAGES_DIR = "artifacts";

/**
 * A PDF chart often splits into caption-less numeric runs around its caption line, so caption-less blocks join the
 * first captioned block of their page; a page without a caption becomes one artifact owned by its first block.
 */
export function buildArtifacts(
  blocks: readonly FigureBlock[],
  chapters: readonly { readonly index: number; readonly title: string }[],
): BookArtifact[] {
  const owners = new Map<number, FigureBlock>();
  for (const block of blocks) if (!owners.has(block.page) || (block.caption && !owners.get(block.page)?.caption)) owners.set(block.page, block);
  const texts = new Map<string, string[]>();
  for (const block of blocks) {
    const owner = block.caption ? block : (owners.get(block.page) ?? block);
    if (block.text) texts.set(owner.id, [...(texts.get(owner.id) ?? []), block.text]);
  }
  return blocks
    .filter((block) => block.caption || owners.get(block.page) === block)
    .map((block) => {
      const chapterIndex = block.chapterIndex ?? null;
      return {
        id: block.id,
        chapterIndex,
        chapterTitle: chapters.find((chapter) => chapter.index === chapterIndex)?.title ?? null,
        page: block.page,
        kind: block.kind,
        caption: block.caption,
        text: (texts.get(block.id) ?? []).join("\n"),
        nearbyText: block.nearbyText,
        status: "pending",
      };
    });
}

/** «Глава 12, стр. 47 — график», or «Стр. 47 — график» when the chapter is unknown. */
export function artifactLabel(artifact: Pick<BookArtifact, "chapterIndex" | "page" | "kind">): string {
  const kind = t(`book.artifact.kind.${artifact.kind}`);
  return artifact.chapterIndex === null
    ? t("book.artifact.label_page", { page: artifact.page, kind })
    : t("book.artifact.label", { chapter: artifact.chapterIndex + 1, page: artifact.page, kind });
}

export async function readArtifacts(bookDir: string): Promise<BookArtifact[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.promises.readFile(path.join(bookDir, ARTIFACTS_FILE), "utf8"));
    return Array.isArray(parsed) ? (parsed as BookArtifact[]) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Written to a temp file and renamed, so a crash never leaves a half-written artifacts file. */
export async function writeArtifacts(bookDir: string, artifacts: readonly BookArtifact[]): Promise<void> {
  const target = path.join(bookDir, ARTIFACTS_FILE);
  await fs.promises.writeFile(`${target}.tmp`, JSON.stringify(artifacts, null, 2), "utf8");
  await fs.promises.rename(`${target}.tmp`, target);
}

/** Sync so cleanup can decide what to keep; an unreadable file counts as undelivered and is kept. */
export function hasUndeliveredArtifacts(bookDir: string): boolean {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(bookDir, ARTIFACTS_FILE), "utf8"));
    return Array.isArray(parsed) && parsed.some((artifact: Partial<BookArtifact>) => artifact.status !== "delivered");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}
