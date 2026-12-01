/**
 * Reading a PDF in the Admin's browser (plan v3.3 §5.2). The PDF NEVER leaves the computer: pdf.js draws each
 * page here and only the WebP pictures are uploaded. Loaded on demand (only when the Admin picks a PDF), so
 * pdf.js never enters any other download.
 */
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { joinPdfText } from "./describe";
import { newCanvas } from "./pictures";
import { pdfScaleFor, type Dim } from "./sizes";

export interface OpenPdf {
  pageCount: number;
  /** Draw page `n` (1-based) with its long edge at the large size. Caller frees the canvas. */
  draw(n: number): Promise<{ canvas: HTMLCanvasElement; size: Dim }>;
  /** The text inside page `n` ("" for a scanned or photo page). */
  text(n: number): Promise<string>;
  close(): Promise<void>;
}

export async function openPdf(file: File): Promise<OpenPdf> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  return {
    pageCount: doc.numPages,
    async draw(n) {
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: pdfScaleFor({ w: base.width, h: base.height }) });
        const size = { w: Math.round(viewport.width), h: Math.round(viewport.height) };
        const canvas = newCanvas(size);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("The browser could not draw the page.");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size.w, size.h);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        return { canvas, size };
      } finally {
        page.cleanup();
      }
    },
    async text(n) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      return joinPdfText(content.items as { str?: string; hasEOL?: boolean }[]);
    },
    async close() {
      await task.destroy();
    },
  };
}
