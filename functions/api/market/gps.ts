/**
 * Photo Marketplace · remove the GPS location from the first part of an original (Owner 25 Dec 2026, Admin switch
 * mp_settings.remove_gps, SQL 20261225_8090).
 *
 * scrubGps works IN PLACE on a COPY of the file's first bytes and NEVER changes their length, so the download can
 * still stream the rest of the object untouched with the same content-length. Camera make / model, lens, date and
 * every other tag stay exactly as uploaded; only the place where the photo was taken goes:
 *
 *   JPEG  APP1 "Exif\0\0": the GPS IFD's values are zeroed, its entries cleared (count 0), and IFD0's GPSInfo
 *         (0x8825) entry stays in place with value 0. APP1 XMP (and extended XMP): the VALUE of every *:GPS*
 *         attribute or element is overwritten with spaces (same length, the XML stays valid). Stops at SOS.
 *   PNG   eXIf chunk: the same TIFF scrub; uncompressed iTXt / tEXt XMP: the same blanking; each edited chunk gets a
 *         fresh CRC32. Stops at IDAT.
 *   TIFF  the file itself is TIFF: IFD0's GPS IFD is scrubbed when everything it needs lies inside the bytes given;
 *         otherwise nothing changes (removed: false, note says why).
 *
 * Every offset is bounds-checked. Anything malformed → the input comes back unchanged with removed: false. Never
 * throws. `note` (optional) says why something could not be checked, for the download's log.
 */

export interface GpsScrubResult {
  bytes: Uint8Array;
  removed: boolean;
  note?: string;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const TAG_GPS_IFD = 0x8825;

class Malformed extends Error {}
class Beyond extends Error {}

/** Outcome of one TIFF block: "removed" GPS, "none" there, or an exception (Malformed / Beyond). */
type TiffOutcome = "removed" | "none";

/**
 * Scrub the GPS IFD of the TIFF structure in b[start, end). Offsets inside TIFF are relative to `start`.
 * `outside` decides what an offset past `end` means: Malformed (a JPEG/PNG block — it must be whole) or Beyond (a
 * TIFF file of which only the head was read).
 */
function scrubTiff(b: Uint8Array, start: number, end: number, outside: typeof Malformed | typeof Beyond): TiffOutcome {
  const len = end - start;
  if (len < 8) throw new Malformed("tiff header");
  let le: boolean;
  if (b[start] === 0x49 && b[start + 1] === 0x49) le = true;
  else if (b[start] === 0x4d && b[start + 1] === 0x4d) le = false;
  else throw new Malformed("tiff byte order");
  const u16 = (o: number) => {
    if (o < 0 || o + 2 > len) throw new outside("u16");
    const i = start + o;
    return le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
  };
  const u32 = (o: number) => {
    if (o < 0 || o + 4 > len) throw new outside("u32");
    const i = start + o;
    return (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3])) >>> 0;
  };
  const zero = (o: number, n: number) => {
    if (o < 0 || n < 0 || o + n > len) throw new outside("zero");
    b.fill(0, start + o, start + o + n);
  };
  if (u16(2) !== 42) throw new Malformed("tiff magic"); // 43 = BigTIFF: not handled, treated as malformed (unchanged)

  const ifd0 = u32(4);
  if (ifd0 < 8) throw new Malformed("ifd0 offset");
  const n0 = u16(ifd0);
  if (ifd0 + 2 + n0 * 12 > len) throw new outside("ifd0 entries");
  let gpsEntry = -1;
  for (let i = 0; i < n0; i++) {
    if (u16(ifd0 + 2 + i * 12) === TAG_GPS_IFD) { gpsEntry = ifd0 + 2 + i * 12; break; }
  }
  if (gpsEntry < 0) return "none";
  const gps = u32(gpsEntry + 8);
  if (gps === 0) return "none"; // already cleared
  if (gps < 8) throw new Malformed("gps offset");

  // Check everything first (an exception leaves the caller's input unchanged), then write.
  const n = u16(gps);
  if (gps + 2 + n * 12 + 4 > len) throw new outside("gps entries");
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const e = gps + 2 + i * 12;
    const size = (TYPE_SIZE[u16(e + 2)] ?? 0) * u32(e + 4);
    if (size > 4) {
      const off = u32(e + 8);
      if (off < 8 || off + size > len) throw new outside("gps value");
      ranges.push([off, size]);
    }
  }
  for (const [off, size] of ranges) zero(off, size);
  // Every entry (tag, type, count, inline value) and the next-IFD pointer → 0: an empty GPS IFD.
  zero(gps, 2 + n * 12 + 4);
  // IFD0 keeps its GPSInfo tag (entry order and length unchanged); its value becomes 0.
  zero(gpsEntry + 8, 4);
  return "removed";
}

const XMP_NS = "http://ns.adobe.com/xap/1.0/\0";
const XMP_EXT_NS = "http://ns.adobe.com/xmp/extension/\0";
const EXIF_HDR = "Exif\0\0";

function startsWith(b: Uint8Array, at: number, end: number, s: string): boolean {
  if (at + s.length > end) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

/** One char per byte (positions match bytes). */
function latin1(b: Uint8Array, start: number, end: number): string {
  let s = "";
  for (let i = start; i < end; i += 8192) s += String.fromCharCode(...b.subarray(i, Math.min(end, i + 8192)));
  return s;
}

// prefix:GPSxxx="value" / 'value'  — any prefix (exif:, exifEX:, drone-dji:Gps…), case-insensitive "gps".
const XMP_ATTR = /([A-Za-z_][\w.-]*:gps[\w.-]*)(\s*=\s*)("[^"]*"|'[^']*')/gi;
// <prefix:GPSxxx …>value</prefix:GPSxxx>  — the whole inner content, nested tags included.
const XMP_ELEM = /<([A-Za-z_][\w.-]*:gps[\w.-]*)(\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/gi;

/** Overwrite the VALUE of every *:GPS* attribute / element in b[start, end) with spaces. True if anything changed. */
function blankXmp(b: Uint8Array, start: number, end: number): boolean {
  const s = latin1(b, start, end);
  let changed = false;
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if (b[start + i] !== 0x20) { b[start + i] = 0x20; changed = true; }
    }
  };
  for (const m of s.matchAll(XMP_ATTR)) {
    const valueAt = (m.index ?? 0) + m[1].length + m[2].length + 1; // after the opening quote
    blank(valueAt, valueAt + m[3].length - 2);
  }
  for (const m of s.matchAll(XMP_ELEM)) {
    if (m[2]?.endsWith("/")) continue; // <x:GPSFoo a="b"/> is empty; its attributes were handled above
    const innerAt = (m.index ?? 0) + 1 + m[1].length + (m[2]?.length ?? 0) + 1; // after "<name …>"
    blank(innerAt, innerAt + m[3].length);
  }
  return changed;
}

function scrubJpeg(b: Uint8Array): { removed: boolean; note?: string } {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new Malformed("no SOI");
  let removed = false;
  let p = 2;
  while (p < b.length) {
    if (p + 4 > b.length) return { removed, note: "JPEG headers continue past the bytes read" };
    if (b[p] !== 0xff) throw new Malformed("marker expected");
    const marker = b[p + 1];
    if (marker === 0xff) { p += 1; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) return { removed }; // SOS / EOI: no more metadata
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    const segLen = (b[p + 2] << 8) | b[p + 3];
    if (segLen < 2) throw new Malformed("segment length");
    const segStart = p + 4;
    const segEnd = p + 2 + segLen;
    if (segEnd > b.length) {
      if (marker === 0xe1) return { removed, note: "a metadata block continues past the bytes read" };
      return { removed, note: "JPEG headers continue past the bytes read" };
    }
    if (marker === 0xe1) {
      if (startsWith(b, segStart, segEnd, EXIF_HDR)) {
        if (scrubTiff(b, segStart + EXIF_HDR.length, segEnd, Malformed) === "removed") removed = true;
      } else if (startsWith(b, segStart, segEnd, XMP_NS)) {
        if (blankXmp(b, segStart + XMP_NS.length, segEnd)) removed = true;
      } else if (startsWith(b, segStart, segEnd, XMP_EXT_NS)) {
        // GUID (32) + full length (4) + offset (4), then a piece of the extended XMP
        const at = segStart + XMP_EXT_NS.length + 40;
        if (at <= segEnd && blankXmp(b, at, segEnd)) removed = true;
      }
    }
    p = segEnd;
  }
  return { removed, note: "JPEG headers continue past the bytes read" };
}

let CRC_TABLE: Uint32Array | null = null;
function crc32(b: Uint8Array, start: number, end: number): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function scrubPng(b: Uint8Array): { removed: boolean; note?: string } {
  if (b.length < 8 || PNG_SIG.some((v, i) => b[i] !== v)) throw new Malformed("no PNG signature");
  const be32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  let removed = false;
  let note: string | undefined;
  let p = 8;
  while (p < b.length) {
    if (p + 12 > b.length) return { removed, note: note ?? "PNG chunks continue past the bytes read" };
    const len = be32(p);
    const type = latin1(b, p + 4, p + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Malformed("chunk type");
    if (type === "IDAT" || type === "IEND") return { removed, note };
    const dStart = p + 8;
    const dEnd = dStart + len;
    if (len > 0x7fffffff || dEnd + 4 > b.length) {
      if (type === "eXIf" || type === "iTXt" || type === "tEXt") return { removed, note: "a metadata chunk continues past the bytes read" };
      return { removed, note: note ?? "PNG chunks continue past the bytes read" };
    }
    let edited = false;
    if (type === "eXIf") {
      edited = scrubTiff(b, dStart, dEnd, Malformed) === "removed";
    } else if (type === "iTXt" || type === "tEXt") {
      const kwEnd = b.indexOf(0, dStart);
      if (kwEnd < 0 || kwEnd >= dEnd) throw new Malformed("text keyword");
      let textAt = kwEnd + 1;
      if (type === "iTXt") {
        const compressed = b[textAt] === 1;
        textAt += 2; // compression flag + method
        for (let k = 0; k < 2; k++) { // language tag, translated keyword
          const z = b.indexOf(0, textAt);
          if (z < 0 || z >= dEnd) throw new Malformed("iTXt fields");
          textAt = z + 1;
        }
        if (compressed) { note = "a compressed XMP text chunk was not checked"; textAt = dEnd; }
      }
      if (textAt < dEnd) edited = blankXmp(b, textAt, dEnd);
    }
    if (edited) {
      removed = true;
      const c = crc32(b, p + 4, dEnd);
      b[dEnd] = c >>> 24; b[dEnd + 1] = (c >>> 16) & 0xff; b[dEnd + 2] = (c >>> 8) & 0xff; b[dEnd + 3] = c & 0xff;
    }
    p = dEnd + 4;
  }
  return { removed, note: note ?? "PNG chunks continue past the bytes read" };
}

export function scrubGps(head: Uint8Array, mime: string): GpsScrubResult {
  const copy = new Uint8Array(head); // never touch the caller's bytes
  try {
    let r: { removed: boolean; note?: string };
    if (mime === "image/jpeg") r = scrubJpeg(copy);
    else if (mime === "image/png") r = scrubPng(copy);
    else if (mime === "image/tiff") r = { removed: scrubTiff(copy, 0, copy.length, Beyond) === "removed" };
    else return { bytes: head, removed: false, note: `type ${mime} not handled` };
    if (copy.length !== head.length) return { bytes: head, removed: false, note: "length changed" }; // cannot happen
    return r.removed ? { bytes: copy, removed: true, ...(r.note ? { note: r.note } : {}) }
                     : { bytes: head, removed: false, ...(r.note ? { note: r.note } : {}) };
  } catch (e) {
    const why = e instanceof Beyond ? "the location data lies past the bytes read"
      : e instanceof Malformed ? `malformed metadata (${e.message})` : "unexpected error";
    return { bytes: head, removed: false, note: why };
  }
}
