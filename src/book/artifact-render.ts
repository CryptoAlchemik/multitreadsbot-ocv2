import fs from "node:fs/promises";
import { createCanvas } from "@napi-rs/canvas";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Longest page image edge in pixels. Source: Claude vision docs, standard tier max long edge 1568 px, which applies to
 * every model (https://platform.claude.com/docs/en/build-with-claude/vision); larger images are only downscaled by the
 * API, so they cost bytes without detail. An A4 page becomes about 1109×1568 (scale ~1.86). pending-user (T11).
 */
export const ARTIFACT_IMAGE_MAX_EDGE_PX = 1568;

/** JPEG quality; the only measured value (page 6 of the BCG PDF, 295 820 B at scale 3). pending-user (T12). */
export const ARTIFACT_JPEG_QUALITY = 80;

/**
 * Largest page image in raw bytes. The strictest documented provider cap is 5 MB base64 per image (Amazon Bedrock,
 * Claude vision docs); base64 adds 4/3, so 5 000 000 × 3/4. The measured candidate is 295 820 B. pending-user (T13).
 */
export const ARTIFACT_IMAGE_MAX_BYTES = 3_750_000;

interface RenderablePage {
  getViewport(params: { scale: number }): { width: number; height: number };
  render(params: Record<string, unknown>): { promise: Promise<void> };
}

/** Renders one 1-based PDF page to a JPEG whose long edge fits ARTIFACT_IMAGE_MAX_EDGE_PX. */
export async function renderArtifactPage(sourcePath: string, pageNumber: number): Promise<Buffer> {
  const data = new Uint8Array(await fs.readFile(sourcePath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, isEvalSupported: false }).promise;
  try {
    const page = (await doc.getPage(pageNumber)) as unknown as RenderablePage;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: ARTIFACT_IMAGE_MAX_EDGE_PX / Math.max(base.width, base.height) });
    const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
    const context = canvas.getContext("2d");
    // JPEG has no alpha: without a white fill the transparent page background turns black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    const jpeg = canvas.toBuffer("image/jpeg", ARTIFACT_JPEG_QUALITY);
    if (jpeg.length > ARTIFACT_IMAGE_MAX_BYTES) throw new Error(`Page image is ${jpeg.length} bytes, above ${ARTIFACT_IMAGE_MAX_BYTES}`);
    return jpeg;
  } finally {
    await doc.destroy();
  }
}
