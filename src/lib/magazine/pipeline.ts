/**
 * The page upload (plan v3.3 §5.1 step 2, §10.2, §10.6, §10.8). Browser only.
 *
 * For each page: draw it → text (PDF text → else read from the picture → else an automatic description,
 * flagged "Needs check") → 3 WebP sizes, each re-opened and fingerprinted → upload → record. After every few
 * pages the file service checks those pages on the store; a page it names as broken is made and sent once more.
 * A page is "done" only when the server confirmed it. Pause stops after the current step; Resume finishes the
 * missing / unconfirmed pages from the same PDF or pictures.
 */
import { addPage, verifyFiles } from "./api";
import { autoDescription, hasRealText, tidyText, type ContentsRow, type TextSource } from "./describe";
import { pageKey, PAGE_SIZES } from "./keys";
import { freeCanvas, makePageSet, newCanvas, openImageFile, type MadeSet } from "./pictures";
import { brokenPages, problemLines } from "./problems";
import { fitLongEdge, LONG_EDGE, type Dim } from "./sizes";
import { uploadMagazineFile } from "./upload";
import { chunk, RECHECK_GROUP, VERIFY_EVERY } from "./work";
import type { PageRecord } from "./types";
import type { OpenPdf } from "./pdfPages";

export type Source = { kind: "pdf"; file: File } | { kind: "images"; files: File[] };

export type PageStatus = "waiting" | "working" | "sent" | "confirmed" | "failed" | "checked";

export interface RunHooks {
  signal: AbortSignal;
  onPage: (pageNo: number, status: PageStatus, note?: string) => void;
  onStep?: (text: string) => void;
  onWait?: (seconds: number) => void;
}

export interface RunInput {
  issueId: string;
  versionId: string;
  issueTitle: string;
  contents: ContentsRow[];
  source: Source;
}

const abortError = () => new DOMException("Paused", "AbortError");
const stopIfPaused = (s: AbortSignal) => { if (s.aborted) throw abortError(); };
export const isPause = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError";

/** A page source that opens the PDF once and hands out drawn pages. */
export interface PageReader {
  pageCount: number;
  draw(n: number): Promise<{ canvas: HTMLCanvasElement; size: Dim; pdfText: string | null }>;
  close(): Promise<void>;
}

/** Open the chosen PDF or pictures. pdf.js loads here, on demand. */
export async function openSource(source: Source): Promise<PageReader> {
  if (source.kind === "pdf") {
    const { openPdf } = await import("./pdfPages");
    const pdf: OpenPdf = await openPdf(source.file);
    return {
      pageCount: pdf.pageCount,
      async draw(n) {
        const { canvas, size } = await pdf.draw(n);
        return { canvas, size, pdfText: await pdf.text(n) };
      },
      close: () => pdf.close(),
    };
  }
  const files = source.files;
  return {
    pageCount: files.length,
    async draw(n) {
      const { bmp, size: src } = await openImageFile(files[n - 1]);
      try {
        const size = fitLongEdge(src, LONG_EDGE.l);
        const canvas = newCanvas(size);
        const g = canvas.getContext("2d");
        if (!g) throw new Error("The browser could not draw the page.");
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, size.w, size.h);
        g.imageSmoothingQuality = "high";
        g.drawImage(bmp, 0, 0, size.w, size.h);
        return { canvas, size, pdfText: null };
      } finally {
        bmp.close();
      }
    },
    close: async () => undefined,
  };
}

/** Text for one page and where it came from (plan §10.6 steps 1–3). */
async function pageText(
  canvas: HTMLCanvasElement, pdfText: string | null, input: RunInput, pageNo: number, hooks: RunHooks,
): Promise<{ text: string; text_source: TextSource; description: string; needs_check: boolean }> {
  if (pdfText && hasRealText(pdfText)) return { text: tidyText(pdfText), text_source: "pdf", description: "", needs_check: false };
  hooks.onStep?.(`Page ${pageNo}: reading text from the picture`);
  try {
    const { readPictureText } = await import("./ocr");
    const r = await readPictureText(canvas);
    const text = tidyText(r.text);
    if (hasRealText(text) && r.confidence >= 40) return { text, text_source: "ocr", description: "", needs_check: true };
  } catch (e) {
    hooks.onPage(pageNo, "working", `Text could not be read from the picture (${e instanceof Error ? e.message : "error"}); a description was added instead.`);
  }
  return { text: "", text_source: "none", description: autoDescription(input.issueTitle, input.contents, pageNo), needs_check: true };
}

async function sendSet(input: RunInput, pageNo: number, set: MadeSet, hooks: RunHooks): Promise<Record<"l" | "m" | "s", string>> {
  const keys = { l: "", m: "", s: "" };
  await Promise.all(PAGE_SIZES.map(async (size) => {
    const key = pageKey(input.issueId, input.versionId, pageNo, size);
    await uploadMagazineFile(key, set[size].blob, "image/webp", { signal: hooks.signal, onWait: hooks.onWait });
    keys[size] = key;
  }));
  return keys;
}

/** Make, upload and record one page. */
async function makeAndSend(reader: PageReader, input: RunInput, pageNo: number, hooks: RunHooks): Promise<void> {
  stopIfPaused(hooks.signal);
  hooks.onPage(pageNo, "working");
  hooks.onStep?.(`Page ${pageNo}: drawing`);
  const { canvas, size, pdfText } = await reader.draw(pageNo);
  let set: MadeSet;
  let words: Awaited<ReturnType<typeof pageText>>;
  try {
    words = await pageText(canvas, pdfText, input, pageNo, hooks);
    stopIfPaused(hooks.signal);
    hooks.onStep?.(`Page ${pageNo}: making pictures`);
    set = await makePageSet(canvas, size);
  } finally {
    freeCanvas(canvas);
  }
  stopIfPaused(hooks.signal);
  hooks.onStep?.(`Page ${pageNo}: uploading`);
  const keys = await sendSet(input, pageNo, set, hooks);
  const rec: PageRecord = {
    key_l: keys.l, key_m: keys.m, key_s: keys.s,
    bytes_l: set.l.bytes, bytes_m: set.m.bytes, bytes_s: set.s.bytes,
    md5_l: set.l.md5, md5_m: set.m.md5, md5_s: set.s.md5,
    width: set.l.w, height: set.l.h,
    ...words,
  };
  await addPage(input.issueId, input.versionId, pageNo, rec);
  hooks.onPage(pageNo, "sent");
}

/** Server check of some pages; returns the ones it found broken (all of them if the check itself failed). */
export async function checkPages(issueId: string, pages: number[]): Promise<{ broken: number[]; problems: string[] }> {
  const broken: number[] = [];
  const problems: string[] = [];
  for (const group of chunk(pages, RECHECK_GROUP)) {
    const ans = await verifyFiles(issueId, group);
    const lines = problemLines(ans);
    const named = brokenPages(lines);
    // A failed check that names no page leaves every page of the group unconfirmed.
    const bad = ans.ok === false && named.length === 0 && lines.length > 0 ? group : named;
    broken.push(...bad.filter((n) => group.includes(n)));
    problems.push(...lines);
  }
  return { broken, problems };
}

export interface RunResult { confirmed: number[]; failed: number[] }

/** Make and send `todo` pages in order, checking on the server every few pages. */
export async function runPages(reader: PageReader, input: RunInput, todo: number[], hooks: RunHooks): Promise<RunResult> {
  const confirmed: number[] = [];
  const failed: number[] = [];
  let failedInARow = 0;

  /** One page; a page that cannot be made or sent is marked failed and the upload goes on (3 in a row: stop). */
  const tryPage = async (n: number): Promise<boolean> => {
    try {
      await makeAndSend(reader, input, n, hooks);
      failedInARow = 0;
      return true;
    } catch (e) {
      if (isPause(e)) throw e;
      failedInARow++;
      hooks.onPage(n, "failed", e instanceof Error ? e.message : "Failed");
      if (failedInARow >= 3) throw e;
      return false;
    }
  };

  for (const group of chunk(todo, VERIFY_EVERY)) {
    const sent: number[] = [];
    for (const n of group) {
      if (await tryPage(n)) sent.push(n);
      else failed.push(n);
    }
    if (!sent.length) continue;
    hooks.onStep?.(`Checking pages ${sent[0]}–${sent[sent.length - 1]} on the server`);
    let { broken } = await checkPages(input.issueId, sent);
    if (broken.length) {
      const again: number[] = [];
      for (const n of broken) if (await tryPage(n)) again.push(n);
      broken = [...broken.filter((n) => !again.includes(n)), ...(again.length ? (await checkPages(input.issueId, again)).broken : [])];
    }
    for (const n of sent) {
      if (broken.includes(n)) { failed.push(n); hooks.onPage(n, "failed", "The server check found a problem twice. Resume to try again."); }
      else { confirmed.push(n); hooks.onPage(n, "confirmed"); }
    }
  }
  return { confirmed, failed };
}

/** Free the OCR engine when the upload ends. */
export async function finishOcr(): Promise<void> {
  const { stopOcr } = await import("./ocr");
  await stopOcr();
}
