import { cleanBookText } from "../chunk.js";

export interface TocTarget {
  title: string;
  /** Resolved path of the spine document the entry points to. */
  basePath: string;
  /** Fragment id after `#`, when present. */
  anchor: string | null;
}

interface Position {
  title: string;
  spineIdx: number;
  offset: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Returns the offset of the start of the tag that carries `id`/`name` = anchor,
 * or 0 when the anchor is missing (the whole document then starts the chapter).
 */
function findAnchorOffset(html: string, anchor: string): number {
  const re = new RegExp(`(?:id|name)=["']${escapeRegExp(anchor)}["']`, "i");
  const match = re.exec(html);
  if (!match) return 0;
  return Math.max(0, html.lastIndexOf("<", match.index));
}

/**
 * Cuts each TOC chapter out of the spine: a chapter runs from its own anchor
 * up to the next TOC entry (in the same or a later document), never to the end
 * of the file. Chapters that span several spine documents include the full
 * documents in between.
 */
export function sliceTocChapters(
  targets: TocTarget[],
  spinePaths: string[],
  spineDocs: Map<string, string>,
  cleanHtml: (html: string) => string,
): Array<{ title: string; text: string }> {
  const positions: Position[] = [];
  for (const target of targets) {
    const spineIdx = spinePaths.indexOf(target.basePath);
    const html = spineDocs.get(target.basePath);
    if (spineIdx === -1 || html === undefined) continue;
    const offset = target.anchor ? findAnchorOffset(html, target.anchor) : 0;
    positions.push({ title: target.title, spineIdx, offset });
  }
  positions.sort((a, b) => a.spineIdx - b.spineIdx || a.offset - b.offset);

  const chapters: Array<{ title: string; text: string }> = [];
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i];
    const end = positions[i + 1] ?? { title: "", spineIdx: spinePaths.length, offset: 0 };
    const text = cleanBookText(cleanHtml(extractRange(start, end, spinePaths, spineDocs)));
    if (text) chapters.push({ title: start.title, text });
  }
  return chapters;
}

function extractRange(
  start: Position,
  end: Position,
  spinePaths: string[],
  spineDocs: Map<string, string>,
): string {
  const docAt = (idx: number): string => spineDocs.get(spinePaths[idx]) ?? "";
  if (start.spineIdx === end.spineIdx) {
    return docAt(start.spineIdx).slice(start.offset, end.offset);
  }
  const parts: string[] = [docAt(start.spineIdx).slice(start.offset)];
  for (let idx = start.spineIdx + 1; idx < end.spineIdx; idx++) {
    parts.push(docAt(idx));
  }
  if (end.spineIdx < spinePaths.length) {
    parts.push(docAt(end.spineIdx).slice(0, end.offset));
  }
  return parts.join("\n\n");
}
