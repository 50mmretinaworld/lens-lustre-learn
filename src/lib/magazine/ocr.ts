/**
 * Reading text from a page picture (OCR) in the Admin's browser — plan v3.3 §10.6 step 2. Tesseract.js, free
 * and open source; nothing leaves the computer.
 *
 * The site's security rules allow scripts, workers and downloads from this site only, so Tesseract's worker,
 * its engine and the English word data are served from our own build (hashed files under /assets), never
 * from a public CDN. Loaded on demand, the first time a page has no PDF text.
 */
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import engUrl from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";

type TessWorker = { recognize(image: HTMLCanvasElement | Blob): Promise<{ data: { text: string; confidence: number } }>; terminate(): Promise<unknown> };

let workerPromise: Promise<TessWorker> | null = null;

/** One worker for the whole upload (the engine takes a few seconds to start). */
function getWorker(): Promise<TessWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import("tesseract.js");
      // Tesseract fetches `${langPath}/eng.traineddata.gz`; our file has a hashed name, so the path ends in "#":
      // the part after # is never sent, and the request goes to exactly our file.
      return (await createWorker("eng", OEM.LSTM_ONLY, {
        workerPath: workerUrl,
        corePath: coreUrl,
        langPath: `${engUrl}#`,
        workerBlobURL: false,
        gzip: true,
      })) as unknown as TessWorker;
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

/** Text read from the picture, tidied; "" when nothing readable was found. */
export async function readPictureText(image: HTMLCanvasElement): Promise<{ text: string; confidence: number }> {
  const w = await getWorker();
  const { data } = await w.recognize(image);
  return { text: data.text ?? "", confidence: Number(data.confidence) || 0 };
}

export async function stopOcr(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  if (p) await (await p).terminate().catch(() => undefined);
}
