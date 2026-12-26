/**
 * Photo Marketplace · the FILE PLAN of one original (SQL 20261226_8110, mp_photos.file_plan). Pure: bytes in, no network.
 *
 * WHY: the download runs in a Cloudflare Function that may only look at a little of the file. So the preview job, which
 * already holds the whole original, writes down exactly what has to change when a buyer downloads it:
 *   - GPS     every place the location sits, anywhere in the file (JPEG incl. extra pictures inside it, PNG incl.
 *             compressed text and chunks after the picture, TIFF at any offset);
 *   - licence where the buyer's licence number goes, so a leaked copy names its licence.
 * The download then only streams the file and applies the plan (createPatcher). The plan belongs to the exact bytes that
 * were approved: the download refuses a file whose ETag changed.
 *
 * PLAN  { v: 1, size, gps: boolean, edits: Edit[] }      sorted by `at`, never overlapping within one use
 * Edit  { at, cut, put?: base64 | fill?: byte, w?: "gps" | "nogps", no?: [offset in put, …], crc?: true }
 *   put      replaces `cut` bytes; fill = `cut` bytes of one value (same length)
 *   w        used only when the Admin switch "Remove GPS location" is ON ("gps") or OFF ("nogps"); absent = always
 *   no       places inside `put` that take the licence number, LICENCE_WIDTH bytes, padded with spaces
 *   crc      `put` is one PNG chunk: its CRC is made after the licence number is in
 *
 * The picture itself (the compressed image data) is never touched. The licence text is ordinary file information: it
 * survives copying and sending the file, but someone who removes all file information removes it too.
 */

export const LICENCE_WIDTH = 32;
export const CHECK_URL = "https://www.50mmretina.com/marketplace/report";
const FIELD = "\u0001".repeat(LICENCE_WIDTH); // stands for the number until a buyer downloads

export class PlanError extends Error {
  constructor(code, message) { super(message); this.name = "PlanError"; this.code = code; }
}
const bad = (m) => { throw new PlanError("metadata_unreadable", m); };

// ── bytes ────────────────────────────────────────────────────────────────────────────────────────────────────────
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
function latin1(b, from = 0, to = b.length) {
  let s = "";
  for (let i = from; i < to; i += 8192) s += String.fromCharCode(...b.subarray(i, Math.min(to, i + 8192)));
  return s;
}
export function toBase64(b) { return btoa(latin1(b)); }
export function fromBase64(s) { return bytesOf(atob(s)); }
const be16 = (n) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const r32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const starts = (b, at, end, s) => {
  if (at + s.length > end) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};
function find(b, s, from, to = b.length) {
  const c0 = s.charCodeAt(0);
  for (let i = b.indexOf(c0, from); i >= 0 && i + s.length <= to; i = b.indexOf(c0, i + 1)) if (starts(b, i, to, s)) return i;
  return -1;
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

let CRC;
export function crc32(b, from = 0, to = b.length) {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ── the edits collected for one file ──────────────────────────────────────────────────────────────────────────────
class Edits {
  constructor() { this.list = []; }
  fill(at, cut, value, w) { if (cut > 0) this.list.push({ at, cut, fill: value, ...(w ? { w } : {}) }); }
  put(at, cut, bytes, extra = {}) {
    const s = latin1(bytes);
    const no = [];
    for (let i = s.indexOf(FIELD); i >= 0; i = s.indexOf(FIELD, i + LICENCE_WIDTH)) no.push(i);
    this.list.push({ at, cut, put: toBase64(bytes), ...(no.length ? { no } : {}), ...extra });
  }
  get gps() { return this.list.some((e) => e.w === "gps"); }
}

// ── XMP (text) ────────────────────────────────────────────────────────────────────────────────────────────────────
const XMP_ATTR = /([A-Za-z_][\w.-]*:gps[\w.-]*)(\s*=\s*)("[^"]*"|'[^']*')/gi;
const XMP_ELEM = /<([A-Za-z_][\w.-]*:gps[\w.-]*)(\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/gi;

/** [from, length] of every GPS value inside XMP text (one char per byte). */
function gpsInXmp(s) {
  const out = [];
  if (/g\0p\0s\0/i.test(s)) return [[0, s.length]]; // UTF-16 XMP with a location: the whole block goes
  for (const m of s.matchAll(XMP_ATTR)) {
    if (m[3].slice(1, -1).trim()) out.push([m.index + m[1].length + m[2].length + 1, m[3].length - 2]);
  }
  for (const m of s.matchAll(XMP_ELEM)) {
    if (m[2]?.endsWith("/") || !m[3].trim()) continue;
    const from = m.index + 1 + m[1].length + (m[2]?.length ?? 0) + 1;
    out.push([from, m[3].length]);
  }
  // an attribute inside an element that is blanked anyway: keep the outer one only
  out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return out.filter((r, i) => !out.some((q, k) => k !== i && q[0] <= r[0] && q[0] + q[1] >= r[0] + r[1] && (q[1] > r[1] || k < i)));
}
function xmpGps(b, from, to, ed) {
  for (const [at, n] of gpsInXmp(latin1(b, from, to))) ed.fill(from + at, n, 0x20, "gps");
}

const licenceText = () => `Licensed from 50mm Retina World. Licence number ${FIELD}. Check it at ${CHECK_URL}`;
const licenceRdf = () =>
  `<rdf:Description rdf:about="" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/" xmlns:mm50="https://www.50mmretina.com/ns/licence/1.0/"` +
  ` xmpRights:Marked="True" xmpRights:WebStatement="${CHECK_URL}" mm50:LicenceNumber="${FIELD}"/>`;
const licenceXmp = () =>
  `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `${licenceRdf()}</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

// ── TIFF structure (a TIFF file, or the Exif block of a JPEG / PNG) ───────────────────────────────────────────────
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const T = { DESCRIPTION: 270, SUB_IFDS: 330, XMP: 700, IRB: 34377, EXIF: 0x8769, GPS: 0x8825 };

function tiffReader(b, start, end) {
  const len = end - start;
  if (len < 8) bad("exif header");
  const le = b[start] === 0x49 && b[start + 1] === 0x49;
  if (!le && !(b[start] === 0x4d && b[start + 1] === 0x4d)) bad("exif byte order");
  const need = (o, n) => { if (!(o >= 0) || o + n > len) bad("exif offset outside the block"); };
  const u16 = (o) => { need(o, 2); const i = start + o; return le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]; };
  const u32 = (o) => {
    need(o, 4); const i = start + o;
    return (le ? b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24) : (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  };
  const w = (n, bytes) => (le ? be32(n).reverse().slice(0, bytes) : be32(n).slice(4 - bytes));
  if (u16(2) === 43) throw new PlanError("unsupported", "BigTIFF is not supported");
  if (u16(2) !== 42) bad("exif magic");
  const ifd = (at) => {
    const n = u16(at);
    need(at, 2 + n * 12); // the next-IFD pointer may be missing in camera Exif blocks
    const entries = [];
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      const type = u16(e + 2), count = u32(e + 4), size = (TYPE_SIZE[type] ?? 0) * count;
      entries.push({ e, tag: u16(e), type, count, size, value: u32(e + 8), data: size > 4 ? u32(e + 8) : e + 8 });
    }
    const p = at + 2 + n * 12;
    return { at, n, entries, next: p + 4 <= len ? u32(p) : 0, hasNext: p + 4 <= len };
  };
  return { len, u16, u32, w, ifd, need, first: u32(4) };
}

/** GPS in every IFD of a TIFF structure at b[start, end). Returns the reader and its first IFD. */
function tiffGps(b, start, end, ed) {
  const t = tiffReader(b, start, end);
  if (t.first < 8) bad("exif first block");
  const seen = new Set();
  const queue = [t.first];
  let ifd0 = null;
  while (queue.length) {
    const at = queue.shift();
    if (!at || seen.has(at)) continue;
    if (seen.size > 200) bad("too many exif blocks");
    seen.add(at);
    let d;
    try { d = t.ifd(at); } catch (e) { if (ifd0 && start > 0) continue; throw e; } // a thumbnail block cut short holds nothing we can read
    ifd0 ??= d;
    for (const x of d.entries) {
      if (x.tag === T.GPS && x.value !== 0) {
        const g = t.ifd(x.value);
        for (const v of g.entries) if (v.size > 4) { t.need(v.data, v.size); ed.fill(start + v.data, v.size, 0, "gps"); }
        ed.fill(start + g.at, 2 + g.n * 12 + (g.hasNext ? 4 : 0), 0, "gps");
        ed.fill(start + x.e + 8, 4, 0, "gps");
      } else if (x.tag === T.XMP && x.size > 4) {
        t.need(x.data, x.size); xmpGps(b, start + x.data, start + x.data + x.size, ed);
      } else if (x.tag === T.IRB && x.size > 4) {
        t.need(x.data, x.size); irbGps(b, start + x.data, start + x.data + x.size, ed);
      } else if (x.tag === T.SUB_IFDS) {
        for (let i = 0; i < Math.min(x.count, 32); i++) queue.push(t.u32(x.data + i * 4));
      }
    }
    if (d.next) queue.push(d.next);
  }
  return { t, ifd0 };
}

/** Photoshop resources: 1058 / 1059 hold Exif, 1060 holds XMP. */
function irbGps(b, from, to, ed) {
  let p = from;
  while (p + 12 <= to && starts(b, p, to, "8BIM")) {
    const id = (b[p + 4] << 8) | b[p + 5];
    let q = p + 6;
    q += 1 + b[q]; if ((q - (p + 6)) % 2) q++;
    if (q + 4 > to) return;
    const n = r32(b, q); q += 4;
    if (q + n > to) return;
    if ((id === 1058 || id === 1059) && n >= 8) tiffGps(b, q, q + n, ed);
    else if (id === 1060) xmpGps(b, q, q + n, ed);
    p = q + n + (n % 2);
  }
}

// ── JPEG ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const NS_XMP = "http://ns.adobe.com/xap/1.0/\0";
const NS_EXT = "http://ns.adobe.com/xmp/extension/\0";
const segment = (marker, payload) => concat([Uint8Array.from([0xff, marker, ...be16(payload.length + 2)]), payload]);

/** Metadata segments of the JPEG that starts at `at`. */
function jpegSegments(b, at) {
  const out = [];
  let p = at + 2;
  for (;;) {
    if (p + 4 > b.length || b[p] !== 0xff) bad("jpeg segment");
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xda || m === 0xd9) return { out, dataAt: p };
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const n = (b[p + 2] << 8) | b[p + 3];
    if (n < 2 || p + 2 + n > b.length) bad("jpeg segment length");
    out.push({ m, at: p, from: p + 4, to: p + 2 + n });
    p += 2 + n;
  }
}

function jpegSegmentGps(b, s, ed) {
  if (s.m === 0xe1 && starts(b, s.from, s.to, "Exif\0")) tiffGps(b, s.from + 6, s.to, ed);
  else if (s.m === 0xe1 && starts(b, s.from, s.to, NS_XMP)) xmpGps(b, s.from + NS_XMP.length, s.to, ed);
  else if (s.m === 0xe1 && starts(b, s.from, s.to, NS_EXT)) xmpGps(b, s.from + NS_EXT.length + 40, s.to, ed);
  else if (s.m === 0xed && starts(b, s.from, s.to, "Photoshop 3.0\0")) irbGps(b, s.from + 14, s.to, ed);
}

function planJpeg(b, ed) {
  if (b[0] !== 0xff || b[1] !== 0xd8) bad("not a jpeg");
  const main = jpegSegments(b, 0);
  for (const s of main.out) jpegSegmentGps(b, s, ed);
  // Extended XMP is one text cut into pieces: a location split between two pieces cannot be blanked piece by piece.
  const ext = main.out.filter((s) => s.m === 0xe1 && starts(b, s.from, s.to, NS_EXT));
  if (ext.length > 1) {
    const sorted = [...ext].sort((x, y) => r32(b, x.from + NS_EXT.length + 36) - r32(b, y.from + NS_EXT.length + 36));
    const pieces = sorted.map((s) => ({ from: s.from + NS_EXT.length + 40, to: s.to }));
    const whole = pieces.map((x) => latin1(b, x.from, x.to)).join("");
    for (const [at, n] of gpsInXmp(whole)) {
      let left = n, pos = at;
      for (const x of pieces) {
        const len = x.to - x.from;
        if (pos < len && left > 0) { const k = Math.min(left, len - pos); ed.fill(x.from + pos, k, 0x20, "gps"); left -= k; pos = 0; } else pos -= Math.min(pos, len);
      }
    }
  }
  // Pictures stored after the first one (phone portrait / HDR files) and anything else behind the image data.
  for (let i = find(b, "\xff\xd8\xff", main.dataAt); i >= 0; i = find(b, "\xff\xd8\xff", i + 3)) {
    let inner; try { inner = jpegSegments(b, i); } catch { continue; }
    for (const s of inner.out) jpegSegmentGps(b, s, ed);
  }
  // A short film stored behind the photo ("motion photo") carries its own location text.
  const film = find(b, "ftyp", main.dataAt);
  if (film >= 0) {
    for (const box of ["\xa9xyz", "loci"]) {
      for (let i = find(b, box, film); i >= 0; i = find(b, box, i + 4)) {
        const n = i >= 4 ? r32(b, i - 4) : 0;
        const blank = box === "loci" ? 0 : 0x20;
        if (n > 12 && n < 1024 && i - 4 + n <= b.length && b.subarray(i + 8, i - 4 + n).some((v) => v !== blank)) ed.fill(i + 8, n - 12, blank, "gps");
      }
    }
  }

  // The licence: a comment every program can read, and the XMP rights block.
  const lead = main.out.filter((s, i) => i < 2 && (s.m === 0xe0 || (s.m === 0xe1 && starts(b, s.from, s.to, "Exif\0")))).pop();
  const at = lead ? lead.to : 2;
  const shifts = [];
  const xmp = main.out.find((s) => s.m === 0xe1 && starts(b, s.from, s.to, NS_XMP));
  const add = [segment(0xfe, bytesOf(licenceText()))];
  if (!xmp) add.push(segment(0xe1, bytesOf(NS_XMP + licenceXmp())));
  else {
    const rdfEnd = find(b, "</rdf:RDF>", xmp.from, xmp.to);
    const extra = bytesOf(licenceRdf());
    if (rdfEnd >= 0 && xmp.to - xmp.at - 2 + extra.length <= 65533) {
      ed.put(xmp.at + 2, 2, Uint8Array.from(be16(xmp.to - xmp.at - 2 + extra.length)));
      ed.put(rdfEnd, 0, extra);
      shifts.push([rdfEnd, extra.length]);
    }
  }
  const block = concat(add);
  ed.put(at, 0, block);
  shifts.push([at, block.length]);
  mpfShift(b, main.out, shifts, ed);
}

/** Multi-picture files keep the place of each picture relative to their own index: keep those numbers right. */
function mpfShift(b, segs, shifts, ed) {
  const s = segs.find((x) => x.m === 0xe2 && starts(b, x.from, x.to, "MPF\0"));
  if (!s) return;
  const base = s.from + 4;
  const moved = (pos) => pos + shifts.reduce((n, [at, k]) => n + (at <= pos ? k : 0), 0);
  const t = tiffReader(b, base, s.to);
  const list = t.ifd(t.first).entries.find((x) => x.tag === 0xb002);
  if (!list || list.size % 16) return;
  t.need(list.data, list.size);
  for (let i = 0; i < list.size / 16; i++) {
    const e = list.data + i * 16;
    const size = t.u32(e + 4), off = t.u32(e + 8);
    if (off === 0) ed.put(base + e + 4, 4, Uint8Array.from(t.w(size + shifts.reduce((n, [, k]) => n + k, 0), 4)));
    else { const now = moved(base + off) - moved(base); if (now !== off) ed.put(base + e + 8, 4, Uint8Array.from(t.w(now, 4))); }
  }
}

// ── PNG ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const PNG_SIG = "\x89PNG\r\n\x1a\n";
function chunk(type, data) {
  const body = concat([bytesOf(type), data]);
  return concat([Uint8Array.from(be32(data.length)), body, Uint8Array.from(be32(crc32(body)))]);
}
const itxt = (keyword, text) => chunk("iTXt", concat([bytesOf(`${keyword}\0\0\0\0\0`), text]));
const PNG_XMP = "XML:com.adobe.xmp";

function planPng(b, ed, inflate) {
  if (!starts(b, 0, b.length, PNG_SIG)) bad("not a png");
  let p = 8, first = true, hasXmp = false, after = 0;
  while (p < b.length) {
    if (p + 12 > b.length) bad("png chunk");
    const n = r32(b, p), type = latin1(b, p + 4, p + 8), from = p + 8, to = from + n;
    if (n > 0x7fffffff || to + 4 > b.length || !/^[A-Za-z]{4}$/.test(type)) bad("png chunk length");
    if (first) { if (type !== "IHDR") bad("png header"); after = to + 4; first = false; }
    const replace = (sub, base) => { // the scrubbed copy of a chunk whose bytes are edited in place
      const copy = applyEdits(b.subarray(from, to), sub.list.map((e) => ({ ...e, at: e.at - base })), { gps: true });
      ed.put(p, 12 + n, chunk(type, copy), { w: "gps" });
    };
    if (type === "eXIf") {
      const sub = new Edits(); tiffGps(b, from, to, sub); if (sub.gps) replace(sub, from);
    } else if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      const k = b.indexOf(0, from);
      if (k < 0 || k >= to) bad("png text");
      const keyword = latin1(b, from, k);
      let at = k + 1, packed = type === "zTXt";
      if (packed) at += 1;
      if (type === "iTXt") {
        packed = b[at] === 1; at += 2;
        for (let i = 0; i < 2; i++) { const z = b.indexOf(0, at); if (z < 0 || z >= to) bad("png text fields"); at = z + 1; }
      }
      if (keyword === PNG_XMP) hasXmp = true;
      let text = b.subarray(at, to);
      if (packed) { try { text = inflate(text); } catch { bad("png compressed text"); } }
      if (/^raw profile type/i.test(keyword)) { // older tools keep Exif / XMP here as hexadecimal text
        const hex = latin1(text).replace(/^\s*\S+\s+\d+\s+/, "").replace(/\s+/g, "");
        const raw = /^[0-9a-f]*$/i.test(hex) ? Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)) : null;
        const sub = new Edits();
        if (raw) {
          const x = starts(raw, 0, raw.length, "Exif\0") ? 6 : 0;
          if (raw[x] === 0x49 || raw[x] === 0x4d) tiffGps(raw, x, raw.length, sub); else if (starts(raw, 0, raw.length, "8BIM")) irbGps(raw, 0, raw.length, sub); else xmpGps(raw, 0, raw.length, sub);
        }
        if (sub.gps) ed.put(p, 12 + n, new Uint8Array(0), { w: "gps" }); // the whole chunk goes
      } else {
        const found = gpsInXmp(latin1(text));
        if (found.length) {
          const clean = new Uint8Array(text);
          for (const [f, len] of found) clean.fill(0x20, f, f + len);
          ed.put(p, 12 + n, keyword === PNG_XMP ? itxt(PNG_XMP, clean) : packed ? new Uint8Array(0)
            : chunk(type, concat([b.subarray(from, at), clean])), { w: "gps" });
        }
      }
    }
    p = to + 4;
    if (type === "IEND") break;
  }
  if (!after) bad("png header");
  ed.put(after, 0, chunk("tEXt", bytesOf(`Comment\0${licenceText()}`)), { crc: true });
  if (!hasXmp) ed.put(after, 0, itxt(PNG_XMP, bytesOf(licenceXmp())), { crc: true });
}

// ── TIFF file ─────────────────────────────────────────────────────────────────────────────────────────────────────
function planTiff(b, ed) {
  const { t, ifd0 } = tiffGps(b, 0, b.length, ed);
  if (!ifd0.hasNext) bad("tiff directory");
  // The directory of the first picture is written again at the end of the file, with the licence in it.
  const pad = b.length % 2;
  const base = b.length + pad;
  const build = (gps) => {
    const old = ifd0.entries.find((x) => x.tag === T.DESCRIPTION && x.type === 2);
    const before = old && old.size ? latin1(b, old.data, old.data + old.size).replace(/\0+$/, "") : "";
    const text = bytesOf(`${before ? `${before} | ` : ""}${licenceText()}\0`);
    const rows = ifd0.entries.filter((x) => x.tag !== T.DESCRIPTION && !(gps && x.tag === T.GPS)).map((x) => ({ tag: x.tag, raw: b.slice(x.e, x.e + 12) }));
    const xmp = ifd0.entries.some((x) => x.tag === T.XMP) ? null : bytesOf(licenceXmp());
    const n = rows.length + 1 + (xmp ? 1 : 0);
    let at = base + 2 + n * 12 + 4;
    const tail = [];
    const out = (tag, type, data) => {
      rows.push({ tag, raw: Uint8Array.from([...t.w(tag, 2), ...t.w(type, 2), ...t.w(data.length, 4), ...t.w(at, 4)]) });
      tail.push(data); at += data.length;
      if (data.length % 2) { tail.push(new Uint8Array(1)); at++; }
    };
    out(T.DESCRIPTION, 2, text);
    if (xmp) out(T.XMP, 1, xmp);
    rows.sort((x, y) => x.tag - y.tag);
    return concat([new Uint8Array(pad), Uint8Array.from(t.w(n, 2)), ...rows.map((r) => r.raw), Uint8Array.from(t.w(ifd0.next, 4)), ...tail]);
  };
  ed.put(4, 4, Uint8Array.from(t.w(base, 4)));
  if (ifd0.entries.some((x) => x.tag === T.GPS)) {
    ed.put(b.length, 0, build(true), { w: "gps" });
    ed.put(b.length, 0, build(false), { w: "nogps" });
  } else ed.put(b.length, 0, build(false));
}

// ── the plan ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** `inflate(bytes)` opens zlib data (PNG text); the job passes node:zlib's inflateSync. Throws PlanError. */
export function planFile(bytes, mime, inflate) {
  const b = bytes instanceof Uint8Array ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  const ed = new Edits();
  if (mime === "image/jpeg") planJpeg(b, ed);
  else if (mime === "image/png") planPng(b, ed, inflate);
  else if (mime === "image/tiff") planTiff(b, ed);
  else throw new PlanError("unsupported", `type ${mime}`);
  // the same place may be named twice (two blocks pointing at one location): merge, drop repeats, sort
  const key = (e) => `${e.w ?? ""}|${e.at}|${e.cut}|${e.put ?? ""}|${e.fill ?? ""}`;
  const uniq = [...new Map(ed.list.map((e) => [key(e), e])).values()].sort((x, y) => x.at - y.at || x.cut - y.cut);
  const edits = mergeFills(uniq);
  for (const gps of [true, false]) checkOrder(edits.filter((e) => used(e, gps)), b.length);
  return { v: 1, size: b.length, gps: edits.some((e) => e.w === "gps"), edits };
}

function mergeFills(list) {
  const out = [];
  for (const e of list) {
    const last = [...out].reverse().find((x) => x.fill !== undefined && x.w === e.w);
    if (e.fill !== undefined && last && last.fill === e.fill && e.at <= last.at + last.cut) last.cut = Math.max(last.cut, e.at + e.cut - last.at);
    else out.push({ ...e });
  }
  return out;
}

const used = (e, gps) => !e.w || (e.w === "gps") === gps;
function checkOrder(list, size) {
  let end = 0;
  for (const e of list) {
    if (!Number.isSafeInteger(e.at) || !Number.isSafeInteger(e.cut) || e.cut < 0 || e.at < end || e.at + e.cut > size) bad("changes overlap");
    end = e.at + e.cut;
  }
}

// ── applying it (the download) ────────────────────────────────────────────────────────────────────────────────────
/** The bytes one edit writes, with the licence number in place. */
function written(e, licence) {
  if (e.fill !== undefined) return new Uint8Array(e.cut).fill(e.fill);
  const out = fromBase64(e.put ?? "");
  if (e.no?.length) {
    const no = bytesOf(String(licence).slice(0, LICENCE_WIDTH).padEnd(LICENCE_WIDTH, " "));
    for (const at of e.no) out.set(no, at);
  }
  if (e.crc) out.set(be32(crc32(out, 4, out.length - 4)), out.length - 4);
  return out;
}

/**
 * Streams a file through its plan: push(chunk) and end() give the pieces to send. `size` = the new length.
 * Throws PlanError when the plan does not fit a file of `fileSize` bytes.
 */
export function createPatcher(plan, { gps, licence, fileSize }) {
  if (!plan || plan.v !== 1 || !Array.isArray(plan.edits) || plan.size !== fileSize) bad("plan does not fit the file");
  if (!/^[0-9A-Z-]{8,32}$/.test(String(licence))) bad("licence number");
  const todo = plan.edits.filter((e) => used(e, gps));
  checkOrder(todo, fileSize);
  const puts = todo.map((e) => written(e, licence));
  const size = fileSize + todo.reduce((n, e, i) => n + puts[i].length - e.cut, 0);
  let pos = 0, i = 0, skip = 0;
  const step = (chunk) => {
    const out = [];
    let c = 0;
    for (;;) {
      if (skip > 0) { const k = Math.min(skip, chunk.length - c); c += k; pos += k; skip -= k; if (skip > 0) return out; }
      if (i < todo.length && todo[i].at <= pos + (chunk.length - c)) {
        const keep = todo[i].at - pos;
        if (keep > 0) { out.push(chunk.subarray(c, c + keep)); c += keep; pos += keep; }
        if (puts[i].length) out.push(puts[i]);
        skip = todo[i].cut; i++;
        continue;
      }
      if (c < chunk.length) { out.push(chunk.subarray(c)); pos += chunk.length - c; }
      return out;
    }
  };
  return { size, push: step, end: () => { if (pos !== fileSize || i !== todo.length || skip) bad("the file ended early"); return []; } };
}

function applyEdits(b, list, { gps }) {
  const todo = mergeFills([...list].sort((x, y) => x.at - y.at)).filter((e) => used(e, gps));
  const out = new Uint8Array(b);
  for (const e of todo) out.set(written(e, ""), e.at);
  return out;
}

/** The whole file at once (the job's own check, and tests). */
export function applyPlan(bytes, plan, { gps, licence }) {
  const p = createPatcher(plan, { gps, licence, fileSize: bytes.length });
  const parts = [...p.push(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)), ...p.end()];
  const out = concat(parts);
  if (out.length !== p.size) bad("wrong length");
  return out;
}
