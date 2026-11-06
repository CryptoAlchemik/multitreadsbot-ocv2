import { t } from "../i18n/index.js";

interface BookProgressLabelParams {
  readonly current: number;
  readonly total: number;
  readonly title: string;
  readonly done: number;
  readonly subChunks: number;
}

export function formatBookProgressLabel(params: BookProgressLabelParams): string {
  const match = params.title.match(/\s*\(part\s+(\d+)\/(\d+)\)\s*$/i);
  const structuralTitle = params.title.replace(/\s*\(part\s+(\d+)\/(\d+)\)\s*$/i, "");
  const title = match
    ? `${structuralTitle}, ${t("book.status.source_part", { part: Number(match[1]), total: Number(match[2]) })}`
    : structuralTitle;
  return t("book.status.progress", {
    ...params,
    title,
  });
}
