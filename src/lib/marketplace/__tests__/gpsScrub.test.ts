// @vitest-environment node
/**
 * Photo Marketplace · GPS removal from the buyer's file (Owner 25 Dec 2026; functions/api/market/gps.ts).
 * Real JPEG / PNG / TIFF files with GPS are made with sharp, scrubbed, then read back with exifr and decoded with
 * sharp: GPS gone, camera details kept, length unchanged, the image still opens.
 */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import exifr from "exifr";
import { scrubGps } from "../../../../functions/api/market/gps";

const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/"
    exif:GPSLatitude="22,34.2057N" tiff:Make="Canon">
   <exif:GPSLongitude>88,21.9463E</exif:GPSLongitude>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

const EXIF = {
  IFD0: { Make: "Canon", Model: "EOS R5" },
  IFD2: { LensModel: "RF24-70mm F2.8 L IS USM", DateTimeOriginal: "2026:12:25 10:30:00" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 1234/100", GPSLongitudeRef: "E", GPSLongitude: "88/1 21/1 5678/100" },
};

/**
 * libvips does not write EXIF tags into a TIFF, so the TIFF is built by hand: a 4×4 RGB big-endian ("MM") file
 * with Make / Model in IFD0 and a real GPS IFD (version, N/E refs, latitude / longitude rationals out of line).
 */
function tiffPhoto(gps: boolean): Uint8Array {
  const buf = new Uint8Array(1024);
  const dv = new DataView(buf.buffer);
  buf.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  let end = 8;
  const alloc = (n: number) => { const at = end; end += n + (n & 1); return at; };
  const ascii = (s: string) => { const b = new TextEncoder().encode(`${s}\0`); const at = alloc(b.length); buf.set(b, at); return [b.length, at] as const; };
  const rationals = (v: number[]) => { const at = alloc(v.length * 4); v.forEach((x, i) => dv.setUint32(at + i * 4, x)); return at; };
  type E = [tag: number, type: number, count: number, value: number];
  const writeIfd = (at: number, entries: E[]) => {
    dv.setUint16(at, entries.length);
    entries.forEach(([t, ty, c, v], i) => {
      const e = at + 2 + i * 12;
      dv.setUint16(e, t); dv.setUint16(e + 2, ty); dv.setUint32(e + 4, c);
      if (ty === 3 && c === 1) dv.setUint16(e + 8, v); else dv.setUint32(e + 8, v);
    });
    dv.setUint32(at + 2 + entries.length * 12, 0);
  };
  const n0 = gps ? 12 : 11;
  const ifd0 = alloc(2 + n0 * 12 + 4);
  const bps = alloc(6); [8, 8, 8].forEach((x, i) => dv.setUint16(bps + i * 2, x));
  const [makeN, make] = ascii("Canon");
  const [modelN, model] = ascii("EOS R5");
  const pixels = alloc(48); buf.fill(0x80, pixels, pixels + 48);
  const entries: E[] = [[256, 3, 1, 4], [257, 3, 1, 4], [258, 3, 3, bps], [259, 3, 1, 1], [262, 3, 1, 2],
    [271, 2, makeN, make], [272, 2, modelN, model], [273, 4, 1, pixels], [277, 3, 1, 3], [278, 3, 1, 4], [279, 4, 1, 48]];
  if (gps) {
    const g = alloc(2 + 5 * 12 + 4);
    const lat = rationals([22, 1, 34, 1, 1234, 100]);
    const lon = rationals([88, 1, 21, 1, 5678, 100]);
    writeIfd(g, [[0, 1, 4, 0x02030000], [1, 2, 2, 0x4e000000], [2, 5, 3, lat], [3, 2, 2, 0x45000000], [4, 5, 3, lon]]);
    entries.push([0x8825, 4, 1, g]);
  }
  writeIfd(ifd0, entries);
  return buf.slice(0, end);
}

async function photo(format: "jpeg" | "png" | "tiff", opts: { gps?: boolean; xmp?: boolean } = {}): Promise<Uint8Array> {
  if (format === "tiff") return tiffPhoto(opts.gps !== false);
  const exif = opts.gps === false ? { IFD0: EXIF.IFD0, IFD2: EXIF.IFD2 } : EXIF;
  let img = sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 120, b: 40 } } }).withExif(exif);
  if (opts.xmp) img = img.withXmp(XMP);
  const out = format === "jpeg" ? img.jpeg() : format === "png" ? img.png() : img.tiff();
  return new Uint8Array(await out.toBuffer());
}

const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

async function readBack(b: Uint8Array) {
  const all = (await exifr.parse(Buffer.from(b), { tiff: true, exif: true, gps: true, xmp: true, mergeOutput: true })) ?? {};
  const gps = await exifr.gps(Buffer.from(b)).catch(() => undefined);
  return { all: all as Record<string, unknown>, gps };
}

async function decodes(b: Uint8Array) {
  const { info } = await sharp(Buffer.from(b)).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height };
}

function pngCrcsOk(b: Uint8Array): boolean {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 8; p + 12 <= b.length;) {
    const len = dv.getUint32(p);
    let c = 0xffffffff;
    for (let i = p + 4; i < p + 8 + len; i++) c = table[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    if (((c ^ 0xffffffff) >>> 0) !== dv.getUint32(p + 8 + len)) return false;
    p += 12 + len;
  }
  return true;
}

describe.each(["jpeg", "png", "tiff"] as const)("scrubGps · %s", (format) => {
  const mime = `image/${format}`;

  it("removes the GPS location, keeps camera, lens and date, same length, still decodes", async () => {
    const src = await photo(format);
    const before = await readBack(src);
    expect(before.gps?.latitude).toBeCloseTo(22.5701, 3);
    const copyOfSrc = new Uint8Array(src);

    const r = scrubGps(src, mime);
    expect(r.removed).toBe(true);
    expect(r.bytes.length).toBe(src.length);
    expect(src).toEqual(copyOfSrc); // the input is never changed

    const after = await readBack(r.bytes);
    expect(after.gps?.latitude).toBeUndefined();
    expect(after.all.GPSLatitude).toBeUndefined();
    expect(after.all.GPSLongitude).toBeUndefined();
    expect(after.all.Make).toBe("Canon");
    expect(after.all.Model).toBe("EOS R5");
    if (format !== "tiff") { // the hand-made TIFF carries camera make / model only
      expect(after.all.LensModel).toBe("RF24-70mm F2.8 L IS USM");
      expect(after.all.DateTimeOriginal).toBeDefined();
    }
    expect(await decodes(r.bytes)).toEqual(format === "tiff" ? { w: 4, h: 4 } : { w: 64, h: 48 });
    if (format === "png") expect(pngCrcsOk(r.bytes)).toBe(true);
  });

  it.skipIf(format === "tiff")("libvips (libexif) re-reads the scrubbed file: no GPS, camera kept", async () => {
    const r = scrubGps(await photo(format), mime);
    const again = new Uint8Array(await sharp(Buffer.from(r.bytes)).keepExif().jpeg().toBuffer());
    const back = await readBack(again);
    expect(back.gps?.latitude).toBeUndefined();
    expect(back.all.Make).toBe("Canon");
  });

  it("a file without GPS: nothing removed, bytes untouched", async () => {
    const src = await photo(format, { gps: false });
    const r = scrubGps(src, mime);
    expect(r.removed).toBe(false);
    expect(r.bytes).toEqual(src);
  });
});

describe("scrubGps · XMP", () => {
  it.each(["jpeg", "png"] as const)("%s: GPS values in XMP attributes and elements become spaces, XML stays valid", async (format) => {
    const src = await photo(format, { xmp: true });
    expect(text(src)).toContain("22,34.2057N");
    const r = scrubGps(src, `image/${format}`);
    expect(r.removed).toBe(true);
    expect(r.bytes.length).toBe(src.length);
    const t = text(r.bytes);
    expect(t).not.toContain("22,34.2057N");
    expect(t).not.toContain("88,21.9463E");
    expect(t).toMatch(/exif:GPSLatitude=" {11}"/);
    expect(t).toMatch(/<exif:GPSLongitude> {11}<\/exif:GPSLongitude>/);
    expect(t).toContain('tiff:Make="Canon"');
    const back = await readBack(r.bytes);
    expect(back.all.Make).toBe("Canon");
    expect(back.gps?.latitude).toBeUndefined();
    expect(await decodes(r.bytes)).toEqual({ w: 64, h: 48 });
    if (format === "png") expect(pngCrcsOk(r.bytes)).toBe(true);
  });
});

describe("scrubGps · only the first part of the file", () => {
  it("JPEG: works on just the head bytes (the rest is streamed untouched)", async () => {
    const src = await photo("jpeg");
    let cut = 2;
    while (!(src[cut] === 0xff && src[cut + 1] === 0xda)) cut++; // up to the image data (SOS)
    cut += 2;
    expect(cut).toBeLessThan(src.length);
    const r = scrubGps(src.subarray(0, cut), "image/jpeg");
    expect(r.removed).toBe(true);
    const joined = new Uint8Array(src.length);
    joined.set(r.bytes, 0);
    joined.set(src.subarray(cut), cut);
    expect((await readBack(joined)).gps?.latitude).toBeUndefined();
    expect(await decodes(joined)).toEqual({ w: 64, h: 48 });
  });

  it("TIFF whose GPS data lies past the bytes read: unchanged, removed false, a note says why", async () => {
    const src = await photo("tiff");
    const r = scrubGps(src.subarray(0, 16), "image/tiff");
    expect(r.removed).toBe(false);
    expect(r.bytes).toEqual(src.subarray(0, 16));
    expect(r.note).toMatch(/past the bytes read/);
  });
});

describe("scrubGps · malformed input never throws and changes nothing", () => {
  it.each([
    ["random bytes as JPEG", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "image/jpeg"],
    ["random bytes as PNG", new Uint8Array(32).fill(7), "image/png"],
    ["random bytes as TIFF", new Uint8Array(32).fill(9), "image/tiff"],
    ["empty", new Uint8Array(0), "image/jpeg"],
    ["webp", new Uint8Array(16), "image/webp"],
  ] as const)("%s", (_n, bytes, mime) => {
    const r = scrubGps(bytes, mime);
    expect(r.removed).toBe(false);
    expect(r.bytes).toEqual(bytes);
  });

  it("JPEG whose GPS IFD offset points outside the Exif block: unchanged", async () => {
    const src = await photo("jpeg");
    const t = text(src);
    const exifAt = t.indexOf("Exif\0\0") + 6;
    const le = t.slice(exifAt, exifAt + 2) === "II";
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    const ifd0 = dv.getUint32(exifAt + 4, le);
    const n = dv.getUint16(exifAt + ifd0, le);
    const bad = new Uint8Array(src);
    const bdv = new DataView(bad.buffer);
    for (let i = 0; i < n; i++) {
      const e = exifAt + ifd0 + 2 + i * 12;
      if (bdv.getUint16(e, le) === 0x8825) bdv.setUint32(e + 8, 0x7ffffff0, le);
    }
    const r = scrubGps(bad, "image/jpeg");
    expect(r.removed).toBe(false);
    expect(r.bytes).toEqual(bad);
    expect(r.note).toMatch(/malformed/);
  });
});
