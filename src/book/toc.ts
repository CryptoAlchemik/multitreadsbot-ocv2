import type { ParsedBook } from "./types.js";

function formatCharCount(chars: number): string {
  return chars.toLocaleString("en-US").replace(/,/g, " ") + " chars";
}

export function formatToc(book: ParsedBook, maxLength = 3800): string {
  if (!book.hasToc || book.chapters.length === 0) {
    return "";
  }

  const lines = book.chapters.map((ch, idx) => {
    const num = idx + 1;
    const count = formatCharCount(ch.text.length);
    return `${num}. ${ch.title} (${count})`;
  });

  const fullText = lines.join("\n");
  if (fullText.length <= maxLength) {
    return fullText;
  }

  let included = 0;
  let currentLength = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineLen = lines[i].length + (i > 0 ? 1 : 0);
    const remaining = lines.length - (i + 1);
    const suffix = remaining > 0 ? `\n… and ${remaining} more` : "";
    if (currentLength + lineLen + suffix.length > maxLength) {
      break;
    }
    currentLength += lineLen;
    included++;
  }

  if (included === 0) {
    return `… ${lines.length} chapters`;
  }

  const remaining = lines.length - included;
  const tail = remaining > 0 ? `\n… and ${remaining} more` : "";
  return lines.slice(0, included).join("\n") + tail;
}

export function splitTocForMessages(text: string, limit = 4000): string[] {
  if (!text) return [];
  if (text.length <= limit) return [text];

  const lines = text.split("\n");
  const result: string[] = [];
  let current = "";

  for (const line of lines) {
    if (!current) {
      current = line;
      continue;
    }
    if (current.length + 1 + line.length <= limit) {
      current += "\n" + line;
    } else {
      result.push(current);
      current = line;
    }
  }

  if (current) {
    result.push(current);
  }

  return result;
}
