import * as fflate from "fflate";
import { XMLParser } from "fast-xml-parser";
import type { ParsedBook, BookChapter } from "../types.js";
import { cleanBookText, splitIntoLogicalChunks } from "../chunk.js";
import { BookParseError, decodeTextBuffer } from "./txt.js";

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_FILES = 2000;

function cleanHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<head\b[^<]*(?:(?!<\/head>)<[^<]*)*<\/head>/gi, "")
    .replace(/<aside\b[^>]*epub:type=["']footnote["'][^>]*>[\s\S]*?<\/aside>/gi, "")
    .replace(/<a\b[^>]*epub:type=["']noteref["'][^>]*>.*?<\/a>/gi, "")
    .replace(/<\/?(?:p|div|h[1-6]|li|blockquote|section|article|title|subtitle|br|hr)\b[^>]*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function resolvePath(baseDir: string, rel: string): string {
  const parts = baseDir ? baseDir.split("/").filter(Boolean) : [];
  for (const seg of rel.split("/")) {
    if (seg === "." || !seg) continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

interface ManifestItem {
  "@_id"?: string;
  "@_href"?: string;
  "@_media-type"?: string;
  "@_properties"?: string;
}

interface SpineItem {
  "@_idref"?: string;
}

function getDir(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function parseNcxPoints(node: unknown): { title: string; href: string }[] {
  if (!node) return [];
  const list = Array.isArray(node) ? node : [node];
  const res: { title: string; href: string }[] = [];
  for (const item of list as Record<string, unknown>[]) {
    const rawTitle = (item.navLabel as Record<string, unknown> | undefined)?.text;
    const href = (item.content as Record<string, string> | undefined)?.["@_src"];
    if (typeof rawTitle === "string" && typeof href === "string") {
      res.push({ title: cleanBookText(rawTitle), href });
    }
    if (item.navPoint) res.push(...parseNcxPoints(item.navPoint));
  }
  return res;
}

export async function parseEpub(buffer: Buffer, fileName: string): Promise<ParsedBook> {
  let unzipped: Record<string, Uint8Array>;
  try {
    let totalSize = 0;
    let count = 0;
    unzipped = fflate.unzipSync(new Uint8Array(buffer), {
      filter(f) {
        count++;
        if (count > MAX_FILES) throw new BookParseError("PARSE_FAILED", "Zip bomb: entry limit exceeded");
        totalSize += f.originalSize;
        if (totalSize > MAX_BYTES) throw new BookParseError("PARSE_FAILED", "Zip bomb: size limit exceeded");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof BookParseError) throw err;
    throw new BookParseError("PARSE_FAILED", `Failed to unzip EPUB: ${(err as Error).message}`);
  }

  const containerEntry = Object.keys(unzipped).find((k) => k.toLowerCase() === "meta-inf/container.xml");
  if (!containerEntry || !unzipped[containerEntry]) {
    throw new BookParseError("PARSE_FAILED", "EPUB missing META-INF/container.xml");
  }

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  const containerDoc = parser.parse(decodeTextBuffer(Buffer.from(unzipped[containerEntry])));
  const rootfile = containerDoc.container?.rootfiles?.rootfile;
  const opfPath = (Array.isArray(rootfile) ? rootfile[0]?.["@_full-path"] : rootfile?.["@_full-path"]) as string;
  if (!opfPath || !unzipped[opfPath]) {
    throw new BookParseError("PARSE_FAILED", "EPUB missing package OPF document");
  }

  const opfDir = getDir(opfPath);
  const opfDoc = parser.parse(decodeTextBuffer(Buffer.from(unzipped[opfPath])));
  const pkg = opfDoc.package ?? opfDoc["opf:package"];
  if (!pkg) throw new BookParseError("PARSE_FAILED", "Invalid OPF XML structure");

  const meta = pkg.metadata;
  const rawTitle = meta?.["dc:title"];
  const title = (typeof rawTitle === "string" ? rawTitle : rawTitle?.["#text"] ?? fileName.replace(/\.[^/.]+$/, "")).trim() || "Untitled";
  const rawCreator = meta?.["dc:creator"];
  const author = (typeof rawCreator === "string" ? rawCreator : rawCreator?.["#text"])?.trim() || undefined;

  const manifestItems = (Array.isArray(pkg.manifest?.item) ? pkg.manifest.item : [pkg.manifest?.item].filter(Boolean)) as ManifestItem[];
  const manifestMap = new Map<string, { href: string; mediaType: string; properties?: string }>();
  for (const item of manifestItems) {
    if (item["@_id"] && item["@_href"]) {
      manifestMap.set(String(item["@_id"]), {
        href: resolvePath(opfDir, String(item["@_href"])),
        mediaType: String(item["@_media-type"] ?? ""),
        properties: item["@_properties"] ? String(item["@_properties"]) : undefined,
      });
    }
  }

  const spineItems = (Array.isArray(pkg.spine?.itemref) ? pkg.spine.itemref : [pkg.spine?.itemref].filter(Boolean)) as SpineItem[];
  const spinePaths: string[] = [];
  for (const ref of spineItems) {
    const idref = ref["@_idref"];
    if (typeof idref === "string") {
      const it = manifestMap.get(idref);
      if (it) spinePaths.push(it.href);
    }
  }

  let tocEntries: { title: string; href: string }[] = [];
  const navItem = manifestItems.find((it) => it["@_properties"]?.includes("nav"));
  if (navItem && navItem["@_href"]) {
    const navPath = resolvePath(opfDir, navItem["@_href"]);
    const navData = unzipped[navPath];
    if (navData) {
      const navHtml = decodeTextBuffer(Buffer.from(navData));
      const aMatches = [...navHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
      for (const m of aMatches) {
        const cleanT = cleanBookText(cleanHtml(m[2]));
        if (cleanT) tocEntries.push({ title: cleanT, href: resolvePath(getDir(navPath), m[1]) });
      }
    }
  }

  if (tocEntries.length === 0) {
    const ncxId = pkg.spine?.["@_toc"];
    const ncxItem = manifestItems.find((it) => it["@_id"] === ncxId || it["@_media-type"] === "application/x-dtbncx+xml");
    if (ncxItem && ncxItem["@_href"]) {
      const ncxPath = resolvePath(opfDir, ncxItem["@_href"]);
      const ncxData = unzipped[ncxPath];
      if (ncxData) {
        const ncxDoc = parser.parse(decodeTextBuffer(Buffer.from(ncxData)));
        const pts = parseNcxPoints(ncxDoc.ncx?.navMap?.navPoint);
        tocEntries = pts.map((p) => ({ title: p.title, href: resolvePath(getDir(ncxPath), p.href) }));
      }
    }
  }

  const rawChapters: { title: string; text: string }[] = [];
  const spineDocs = new Map<string, string>();
  for (const sp of spinePaths) {
    const data = unzipped[sp];
    if (data) spineDocs.set(sp, decodeTextBuffer(Buffer.from(data)));
  }

  if (tocEntries.length > 0) {
    let firstTocSpineIdx = spinePaths.length;
    for (const entry of tocEntries) {
      const basePath = entry.href.split("#")[0];
      const anchor = entry.href.includes("#") ? entry.href.split("#")[1] : null;
      const docHtml = spineDocs.get(basePath);
      if (!docHtml) continue;

      const spIdx = spinePaths.indexOf(basePath);
      if (spIdx !== -1 && spIdx < firstTocSpineIdx) firstTocSpineIdx = spIdx;

      let partHtml = docHtml;
      if (anchor) {
        const m = docHtml.match(new RegExp(`(?:id|name)=["']${anchor}["'][^>]*>`, "i"));
        if (m && m.index !== undefined) partHtml = docHtml.slice(m.index);
      }
      const text = cleanBookText(cleanHtml(partHtml));
      if (text) rawChapters.push({ title: entry.title, text });
    }

    if (rawChapters.length > 0 && firstTocSpineIdx > 0) {
      const frontTexts: string[] = [];
      for (let i = 0; i < firstTocSpineIdx; i++) {
        const h = spineDocs.get(spinePaths[i]);
        if (h) {
          const t = cleanBookText(cleanHtml(h));
          if (t) frontTexts.push(t);
        }
      }
      if (frontTexts.length > 0) {
        rawChapters[0].text = frontTexts.join("\n\n") + "\n\n" + rawChapters[0].text;
      }
    }
  }

  let hasToc = false;
  let chapters: BookChapter[] = [];

  if (rawChapters.length > 0) {
    hasToc = true;
    chapters = rawChapters.map((ch, idx) => ({ index: idx, title: ch.title || `Chapter ${idx + 1}`, text: ch.text }));
  } else {
    const allTexts: string[] = [];
    for (const sp of spinePaths) {
      const h = spineDocs.get(sp);
      if (h) {
        const t = cleanBookText(cleanHtml(h));
        if (t) allTexts.push(t);
      }
    }
    const fullText = allTexts.join("\n\n");
    if (!fullText) throw new BookParseError("EMPTY_BOOK", "EPUB contains no readable text");
    const chunks = splitIntoLogicalChunks(fullText);
    chapters = chunks.map((chunk, idx) => ({ index: idx, title: `Part ${idx + 1}`, text: chunk }));
  }

  if (chapters.length === 0 || chapters.every((c) => !c.text)) {
    throw new BookParseError("EMPTY_BOOK", "No text extracted from EPUB");
  }

  return { format: "epub", title, author, chapters, hasToc };
}
