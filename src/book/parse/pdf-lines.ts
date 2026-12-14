/** The pdfjs text item shapes read here; marked-content items come only with `includeMarkedContent: true`. */
export interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
  type?: string;
  tag?: string | null;
}

export interface PageLines {
  readonly lines: string[];
  /** Non-blank text items that sat inside an Artifact and were dropped. */
  readonly artifactItems: number;
}

/**
 * Builds the lines of one page from pdfjs items. Text inside a marked-content `Artifact` (page furniture such as
 * running headers and page numbers in a tagged PDF) is dropped. pdfjs does not expose the artifact /Type or /Subtype,
 * so every Artifact is treated alike. An untagged PDF has no such items and yields the plain hasEOL lines.
 */
export function pageLinesFromItems(items: readonly PdfTextItem[]): PageLines {
  const lines: string[] = [];
  const open: (string | null | undefined)[] = [];
  let current = "";
  let artifactItems = 0;
  for (const item of items) {
    if (item.type === "beginMarkedContent" || item.type === "beginMarkedContentProps") {
      open.push(item.tag);
      continue;
    }
    if (item.type === "endMarkedContent") {
      open.pop();
      continue;
    }
    if (typeof item.str === "string") {
      if (open.includes("Artifact")) {
        if (item.str.trim()) artifactItems++;
      } else {
        current += current ? ` ${item.str}` : item.str;
      }
    }
    if (item.hasEOL && current) {
      lines.push(current);
      current = "";
    }
  }
  if (current) lines.push(current);
  return { lines, artifactItems };
}
