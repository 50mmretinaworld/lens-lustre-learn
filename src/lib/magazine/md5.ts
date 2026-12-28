/**
 * MD5 fingerprint of a file's exact bytes (plan v3.3 §10.2). The file store's ETag of a single-part upload is
 * the MD5 of its bytes, so the server check can compare the stored file with the record without downloading it.
 */
import SparkMD5 from "spark-md5";

/** Lowercase hex MD5 of the bytes. */
export function md5OfBuffer(buf: ArrayBuffer | Uint8Array): string {
  const ab = buf instanceof Uint8Array ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf;
  return SparkMD5.ArrayBuffer.hash(ab as ArrayBuffer);
}

/** Lowercase hex MD5 of a Blob / File (read in 4 MB steps so a 10 MB music file does not block the page). */
export async function md5OfBlob(blob: Blob): Promise<string> {
  const STEP = 4 * 1024 * 1024;
  const spark = new SparkMD5.ArrayBuffer();
  for (let at = 0; at < blob.size; at += STEP) {
    spark.append(await readBytes(blob.slice(at, at + STEP)));
  }
  return spark.end();
}

/** Blob → bytes (FileReader where Blob.arrayBuffer is missing, e.g. older WebViews and jsdom). */
function readBytes(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === "function") return b.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error("The file could not be read."));
    r.readAsArrayBuffer(b);
  });
}
