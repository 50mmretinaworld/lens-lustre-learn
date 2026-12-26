// @vitest-environment node
/**
 * Photo Marketplace · the file plan (shared/marketFilePlan.mjs, SQL 20261226_8110).
 * For real files: the location is gone wherever it sat, the licence number is in the file, the picture's own pixels are
 * identical, and streaming the file in odd pieces gives the same bytes as doing it at once.
 */
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import exifr from "exifr";
import { PlanError, applyPlan, crc32, createPatcher, planFile, type FilePlan } from "../../../../shared/marketFilePlan.mjs";

const NO = "50MM-2026-000123-ABCD";
const EXIF = {
  IFD0: { Make: "Canon", Model: "EOS R5" },
  IFD2: { LensModel: "RF24-70mm F2.8 L IS USM" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 1234/100", GPSLongitudeRef: "E", GPSLongitude: "88/1 21/1 5678/100" },
};
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" exif:GPSLatitude="22,34.2057N" dc:format="kept"><exif:GPSLongitude>88,21.9463E</exif:GPSLongitude></rdf:Description></rdf:RDF></x:xmpmeta>`;
const inflate = (b: Uint8Array) => new Uint8Array(inflateSync(b));
const latin = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const cat = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p.map((x) => Buffer.from(x))));
const str = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const PLACE = /22,34\.2057N|88,21\.9463E/;

async function photo(format: "jpeg" | "png", o: { gps?: boolean; xmp?: boolean } = {}) {
  let img = sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .withExif(o.gps === false ? { IFD0: EXIF.IFD0 } : EXIF);
  if (o.xmp) img = img.withXmp(XMP);
  return new Uint8Array(await (format === "jpeg" ? img.jpeg() : img.png()).toBuffer());
}
function pngChunk(type: string, data: Uint8Array) {
  const n = Buffer.alloc(4); n.writeUInt32BE(data.length);
  const body = cat(str(type), data);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body));
  return cat(n, body, c);
}
function pngOk(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const types: string[] = [];
  for (let p = 8; p < b.length;) {
    const n = v.getUint32(p);
    if (crc32(b, p + 4, p + 8 + n) !== v.getUint32(p + 8 + n)) return null;
    types.push(latin(b.subarray(p + 4, p + 8)));
    p += 12 + n;
  }
  return types;
}
/** Little-endian TIFF with the directory and the location at the very END, behind `pad` bytes. */
function tiff(pad = 0, o: { gps?: boolean; magic?: number } = {}) {
  const px = Buffer.alloc(48 + pad, 0x80);
  const head = Buffer.from([0x49, 0x49, o.magic ?? 42, 0, 0, 0, 0, 0]);
  const dirAt = 8 + px.length;
  head.writeUInt32LE(dirAt, 4);
  const gps = o.gps !== false;
  const n = gps ? 12 : 11;
  const after = dirAt + 2 + n * 12 + 4;
  const bits = Buffer.alloc(6); [8, 8, 8].forEach((x, i) => bits.writeUInt16LE(x, i * 2));
  const desc = Buffer.from("My bridge\0", "latin1");
  const gpsAt = after + 16, latAt = gpsAt + 2 + 2 * 12 + 4;
  const row = (tag: number, type: number, count: number, value: number) => {
    const r = Buffer.alloc(12); r.writeUInt16LE(tag, 0); r.writeUInt16LE(type, 2); r.writeUInt32LE(count, 4); r.writeUInt32LE(value, 8); return r;
  };
  const rows = [row(256, 3, 1, 4), row(257, 3, 1, 4), row(258, 3, 3, after), row(259, 3, 1, 1), row(262, 3, 1, 2), row(270, 2, 10, after + 6),
    row(273, 4, 1, 8), row(277, 3, 1, 3), row(278, 3, 1, 4), row(279, 4, 1, 48), row(284, 3, 1, 1), ...(gps ? [row(0x8825, 4, 1, gpsAt)] : [])];
  const count = Buffer.alloc(2); count.writeUInt16LE(n);
  const parts = [head, px, count, ...rows, Buffer.alloc(4), bits, desc];
  if (gps) {
    const lat = Buffer.alloc(24); [22, 1, 34, 1, 1234, 100].forEach((x, i) => lat.writeUInt32LE(x, i * 4));
    const gn = Buffer.alloc(2); gn.writeUInt16LE(2);
    parts.push(gn, row(1, 2, 2, 0x4e), row(2, 5, 3, latAt), Buffer.alloc(4), lat);
  }
  return new Uint8Array(Buffer.concat(parts));
}
const LAT_LE = Buffer.from([22, 0, 0, 0, 1, 0, 0, 0, 34, 0, 0, 0]).toString("latin1");

async function check(file: Uint8Array, mime: string) {
  const plan = JSON.parse(JSON.stringify(planFile(file, mime, inflate))) as FilePlan; // as it comes back from the database
  const clean = applyPlan(file, plan, { gps: true, licence: NO });
  const kept = applyPlan(file, plan, { gps: false, licence: NO });
  for (const out of [clean, kept]) {
    expect(latin(out)).toContain(NO);
    const a = await sharp(Buffer.from(file)).raw().toBuffer();
    expect((await sharp(Buffer.from(out)).raw().toBuffer()).equals(a)).toBe(true);
  }
  // streamed in odd pieces = the same bytes, and the size said first is the real one
  for (const step of [1, 7, 4096]) {
    const p = createPatcher(plan, { gps: true, licence: NO, fileSize: file.length });
    const parts: Uint8Array[] = [];
    for (let i = 0; i < file.length; i += step) parts.push(...p.push(file.subarray(i, i + step)));
    parts.push(...p.end());
    const all = new Uint8Array(Buffer.concat(parts));
    expect(all.length).toBe(p.size);
    expect(Buffer.from(all).equals(Buffer.from(clean))).toBe(true);
  }
  // nothing left to remove
  expect(planFile(clean, mime, inflate).gps).toBe(false);
  return { plan, clean, kept };
}
const place = (b: Uint8Array) => exifr.gps(Buffer.from(b)).catch(() => undefined);

describe("file plan · JPEG", () => {
  it("Exif and XMP location go, camera details and other XMP stay, licence is in the comment and the XMP", async () => {
    const { plan, clean, kept } = await check(await photo("jpeg", { xmp: true }), "image/jpeg");
    expect(plan.gps).toBe(true);
    expect(await place(clean)).toBeUndefined();
    expect(latin(clean)).not.toMatch(PLACE);
    expect((await place(kept))?.latitude).toBeCloseTo(22.57, 1);
    const all = await exifr.parse(Buffer.from(clean), { tiff: true, xmp: true, mergeOutput: true });
    expect(all.Model).toBe("EOS R5");
    expect(all.LicenceNumber.trim()).toBe(NO);
    expect(all.format).toBe("kept");
  });
  it("a photo without any information still gets its licence", async () => {
    const plain = new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background: "#345" } }).jpeg().toBuffer());
    const { plan } = await check(plain, "image/jpeg");
    expect(plan.gps).toBe(false);
  });
  it("a location 300 KB into the file, a second picture and a motion-photo film are found", async () => {
    const one = await photo("jpeg", { gps: false });
    const app = (n: number) => cat(new Uint8Array([0xff, 0xea, (n + 2) >> 8, (n + 2) & 255]), new Uint8Array(n));
    const xmpSeg = (() => { const d = str(`http://ns.adobe.com/xap/1.0/\0${XMP}`); return cat(new Uint8Array([0xff, 0xe1, (d.length + 2) >> 8, (d.length + 2) & 255]), d); })();
    const far = cat(one.subarray(0, 2), app(60000), app(60000), app(60000), app(60000), app(60000), xmpSeg, one.subarray(2));
    const box = (t: string, d: Uint8Array) => { const n = Buffer.alloc(4); n.writeUInt32BE(d.length + 8); return cat(n, str(t), d); };
    const film = cat(box("ftyp", str("mp42")), box("\xa9xyz", str("\x00\x12\x15\xc7+22.5701+088.3658/")));
    const { clean, kept } = await check(cat(far, await photo("jpeg"), film), "image/jpeg");
    expect(latin(clean)).not.toMatch(PLACE);
    expect(latin(clean)).not.toContain("+22.5701");
    expect(latin(kept)).toContain("+22.5701");
    const second = clean.subarray(latin(clean).indexOf("\xff\xd8\xff", 1000));
    expect(await place(second)).toBeUndefined();
  });
  it("keeps the index of a multi-picture file right", async () => {
    const a = await photo("jpeg", { gps: false }), b2 = await photo("jpeg", { gps: false });
    const mp = Buffer.alloc(4 + 8 + 2 + 12 + 4 + 32);
    mp.write("MPF\0", 0, "latin1"); mp.write("MM\0*", 4, "latin1"); mp.writeUInt32BE(8, 8);
    mp.writeUInt16BE(1, 12); mp.writeUInt16BE(0xb002, 14); mp.writeUInt16BE(7, 16); mp.writeUInt32BE(32, 18); mp.writeUInt32BE(26, 22);
    const segAt = 2, base = segAt + 4 + 4, total = a.length + mp.length + 4;
    mp.writeUInt32BE(total, 4 + 26 + 4); mp.writeUInt32BE(0, 4 + 26 + 8);
    mp.writeUInt32BE(b2.length, 4 + 26 + 16 + 4); mp.writeUInt32BE(total - base, 4 + 26 + 16 + 8);
    // Exif first, then the index
    const exifEnd = 2 + 2 + a[4] * 256 + a[5];
    const file = cat(a.subarray(0, exifEnd), new Uint8Array([0xff, 0xe2, 0, mp.length + 2]), mp, a.subarray(exifEnd), b2);
    const f = Buffer.from(file); const at0 = f.indexOf("MPF\0", 0, "latin1") + 4;
    f.writeUInt32BE(total - at0, at0 + 26 + 16 + 8);
    const { clean } = await check(new Uint8Array(f), "image/jpeg");
    const c = Buffer.from(clean); const at = c.indexOf("MPF\0", 0, "latin1") + 4;
    const second = at + c.readUInt32BE(at + 26 + 16 + 8);
    expect(c.subarray(second, second + b2.length).equals(Buffer.from(b2))).toBe(true);
    expect(c.readUInt32BE(at + 26 + 4)).toBe(second);
  });
  it("a damaged information block is refused, not passed on", async () => {
    const f = Buffer.from(await photo("jpeg"));
    const t = f.indexOf("Exif\0\0", 0, "latin1") + 6;
    f.writeUInt32LE(0xfffff0, t + 4); f.writeUInt32BE(0xfffff0, t + 4);
    expect(() => planFile(new Uint8Array(f), "image/jpeg", inflate)).toThrow(PlanError);
  });
});

describe("file plan · PNG", () => {
  it("Exif location goes; every chunk is still valid", async () => {
    const { clean } = await check(await photo("png"), "image/png");
    expect(await place(clean)).toBeUndefined();
    expect(pngOk(clean)).toContain("tEXt");
  });
  it("compressed XMP, a chunk behind the picture and hexadecimal profiles are cleaned", async () => {
    const base = await photo("png", { gps: false });
    const end = base.length - 12, z = (s: string) => new Uint8Array(deflateSync(Buffer.from(s, "latin1")));
    const packedXmp = pngChunk("iTXt", cat(str("XML:com.adobe.xmp\0\x01\0\0\0"), z(XMP)));
    const hex = Buffer.from(XMP, "latin1").toString("hex");
    const profile = pngChunk("zTXt", cat(str("Raw profile type xmp\0\0"), z(`\nxmp\n    ${XMP.length}\n${hex}\n`)));
    const { clean, kept } = await check(cat(base.subarray(0, 33), packedXmp, base.subarray(33, end), profile, base.subarray(end)), "image/png");
    expect(pngOk(clean)).not.toBeNull();
    expect(pngOk(clean)).not.toContain("zTXt");
    expect(latin(clean)).not.toMatch(PLACE);
    expect(latin(clean)).toContain('dc:format="kept"');
    expect(pngOk(kept)).toContain("zTXt");
  });
});

describe("file plan · TIFF", () => {
  it.each([0, 300_001])("location behind %i bytes goes, title stays, licence is added", async (pad) => {
    const { clean, kept } = await check(tiff(pad), "image/tiff");
    expect(latin(clean)).not.toContain(LAT_LE);
    expect(latin(kept)).toContain(LAT_LE);
    expect(latin(clean)).toContain("My bridge | Licensed from 50mm Retina World");
  });
  it("BigTIFF is refused", () => {
    expect(() => planFile(tiff(0, { magic: 43 }), "image/tiff", inflate)).toThrow(/BigTIFF/);
  });
});

describe("file plan · the download refuses a plan that does not fit", () => {
  it("other size, other version, bad licence number", async () => {
    const f = await photo("jpeg");
    const plan = planFile(f, "image/jpeg", inflate);
    expect(() => createPatcher(plan, { gps: true, licence: NO, fileSize: f.length + 1 })).toThrow(PlanError);
    expect(() => createPatcher({ ...plan, v: 2 as 1 }, { gps: true, licence: NO, fileSize: f.length })).toThrow(PlanError);
    expect(() => createPatcher(plan, { gps: true, licence: "x\"/>", fileSize: f.length })).toThrow(PlanError);
  });
});
