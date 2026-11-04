import { joinTitles, type RawChapter } from "./structure.js";

export interface SectionNode {
  /** Cleaned <title> text; empty when the section has no title. */
  title: string;
  /** Cleaned text outside child sections (the section's own paragraphs). */
  ownText: string;
  children: SectionNode[];
}

type CleanFn = (xml: string) => string;

const OPEN_SECTION_RE = /<section\b[^>]*>/i;
const TITLE_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;

/**
 * Splits a fragment of XML into the sibling <section> elements it contains and
 * the text between them. Sections nest by counting open/close tags.
 */
export function parseSections(
  xml: string,
  clean: CleanFn,
): { sections: SectionNode[]; leadingText: string } {
  const sections: SectionNode[] = [];
  let cursor = 0;
  let leadingEnd = -1;

  while (cursor < xml.length) {
    const open = OPEN_SECTION_RE.exec(xml.slice(cursor));
    if (!open) break;
    const openAt = cursor + open.index;
    if (leadingEnd === -1) leadingEnd = openAt;
    const innerStart = openAt + open[0].length;
    const innerEnd = findMatchingClose(xml, innerStart);
    if (innerEnd === -1) break;

    const inner = xml.slice(innerStart, innerEnd);
    const { sections: children } = parseSections(inner, clean);
    // Only the section's own markup counts for its title and text: nested sections are removed first.
    const ownSource = removeSections(inner, children.length > 0);
    const titleMatch = TITLE_RE.exec(ownSource);
    sections.push({
      title: titleMatch ? clean(titleMatch[1]) : "",
      ownText: clean(ownSource.replace(TITLE_RE, "")),
      children,
    });
    cursor = innerEnd + "</section>".length;
  }

  const leading = leadingEnd === -1 ? xml : xml.slice(0, leadingEnd);
  return { sections, leadingText: clean(leading) };
}

/** Returns the index of the `</section>` that closes the section whose body starts at `from`. */
function findMatchingClose(xml: string, from: number): number {
  const tagRe = /<\/?section\b[^>]*>/gi;
  tagRe.lastIndex = from;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xml)) !== null) {
    if (match[0].startsWith("</")) {
      depth--;
      if (depth === 0) return match.index;
    } else {
      depth++;
    }
  }
  return -1;
}

/** Drops child <section> elements so only the section's own markup remains. */
function removeSections(inner: string, hasChildren: boolean): string {
  if (!hasChildren) return inner;
  let out = inner;
  let guard = 0;
  while (guard++ < 10_000) {
    const open = OPEN_SECTION_RE.exec(out);
    if (!open) break;
    const innerStart = open.index + open[0].length;
    const close = findMatchingClose(out, innerStart);
    if (close === -1) break;
    out = out.slice(0, open.index) + out.slice(close + "</section>".length);
  }
  return out;
}

/**
 * Flattens the section tree into chapters, depth-first:
 * - a leaf section with text is one chapter;
 * - a parent with children yields "Parent. Child" for each child;
 * - a parent's own intro text is its own chapter when it has a title, otherwise
 *   it is prepended to the first child so no text is lost.
 */
export function flattenSections(nodes: SectionNode[]): RawChapter[] {
  const out: RawChapter[] = [];
  for (const node of nodes) flattenNode(node, "", out);
  return out;
}

function flattenNode(node: SectionNode, parentTitle: string, out: RawChapter[]): void {
  const title = joinTitles(parentTitle, node.title);
  if (node.children.length === 0) {
    if (node.ownText) out.push({ title, text: node.ownText });
    return;
  }
  if (node.ownText && node.title) {
    out.push({ title, text: node.ownText });
  } else if (node.ownText) {
    const first = node.children[0];
    first.ownText = first.ownText ? `${node.ownText}\n\n${first.ownText}` : node.ownText;
  }
  for (const child of node.children) flattenNode(child, title, out);
}
