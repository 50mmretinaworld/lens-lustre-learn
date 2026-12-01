// @vitest-environment node
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  commonFolder, fileProblem, isMagazineKey, MAGAZINE_CACHE_CONTROL, magazineUploadRule, pageProblemText, planMove, purgePrefix, randomFolder,
} from "../../supabase/functions/_shared/magazineFiles";
import { signedPutHeaders } from "../../supabase/functions/_shared/uploadDeclaration";

const ROOT = path.resolve(__dirname, "../..");
const ISSUE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const page = `magazine/${ISSUE}/ab12cd34/p0001-l.webp`;
const music = `magazine/${ISSUE}/ab12cd34/music-ab12cd34.mp3`;

describe("Magazine upload rule (plan §7: admins only, WebP + music only, year-long cache signed)", () => {
  it("does not touch other folders", () => {
    expect(magazineUploadRule("post-images/u/x.webp", "image/webp", 10, false)).toEqual({ applies: false });
  });
  it("refuses members, the Trash folder, other types and paths outside an issue folder", () => {
    expect(magazineUploadRule(page, "image/webp", 10, false)).toMatchObject({ applies: true, ok: false, status: 403 });
    expect(magazineUploadRule(`magazine-trash/abc/p.webp`, "image/webp", 10, true)).toMatchObject({ ok: false, status: 403 });
    for (const t of ["text/html", "application/pdf", "image/jpeg", "image/svg+xml", "application/octet-stream"]) {
      expect(magazineUploadRule(page, t, 10, true), t).toMatchObject({ ok: false, status: 415 });
    }
    expect(magazineUploadRule(`magazine/not-a-uuid/f/p.webp`, "image/webp", 10, true)).toMatchObject({ ok: false, status: 415 });
    expect(magazineUploadRule(`magazine/${ISSUE}/p.webp`, "image/webp", 10, true)).toMatchObject({ ok: false, status: 415 });
    expect(magazineUploadRule(page.replace(".webp", ".html"), "image/webp", 10, true)).toMatchObject({ ok: false, status: 415 });
  });
  it("accepts admin WebP pages and music ≤ 10 MB, with the immutable cache header", () => {
    expect(magazineUploadRule(page, "image/webp", 10, true)).toEqual({ applies: true, ok: true, cacheControl: MAGAZINE_CACHE_CONTROL });
    expect(magazineUploadRule(music, "audio/mpeg", 10 * 1024 * 1024, true)).toMatchObject({ ok: true });
    expect(magazineUploadRule(music, "audio/mpeg", 10 * 1024 * 1024 + 1, true)).toMatchObject({ ok: false, status: 413 });
  });
  it("signs cache-control first (SigV4 order) only when asked", () => {
    const h = signedPutHeaders("x.r2.dev", { size: 5, contentType: "image/webp" }, MAGAZINE_CACHE_CONTROL);
    expect(h.signedHeaders).toBe("cache-control;content-length;content-type;host");
    expect(h.canonicalHeaders.startsWith(`cache-control:${MAGAZINE_CACHE_CONTROL}\n`)).toBe(true);
    expect(signedPutHeaders("x.r2.dev", { size: 5, contentType: "image/webp" }).signedHeaders).toBe("content-length;content-type;host");
  });
  it("isMagazineKey covers both folders", () => {
    expect(isMagazineKey(page)).toBe(true);
    expect(isMagazineKey("magazine-trash/a/b.webp")).toBe(true);
    expect(isMagazineKey("magazines/x")).toBe(false);
    expect(isMagazineKey(null)).toBe(false);
  });
});

describe("server file check", () => {
  const want = { bytes: 100, md5: "0123456789abcdef0123456789abcdef", kind: "picture" as const };
  const ok = { status: 200, length: 100, contentType: "image/webp", etag: '"0123456789abcdef0123456789abcdef"' };
  it("accepts the exact file", () => expect(fileProblem(ok, want)).toBeNull());
  it("names each failure", () => {
    expect(fileProblem({ ...ok, status: 404 }, want)).toBe("missing");
    expect(fileProblem({ ...ok, contentType: "image/png" }, want)).toBe("wrong type");
    expect(fileProblem({ ...ok, length: 99 }, want)).toBe("wrong size");
    expect(fileProblem({ ...ok, etag: '"ffff"' }, want)).toBe("wrong fingerprint");
    expect(fileProblem({ ...ok, etag: '"0123456789abcdef0123456789abcdef-2"' }, want)).toBe("wrong fingerprint");
    expect(fileProblem({ ...ok, contentType: "audio/mpeg" }, { ...want, kind: "music" })).toBeNull();
  });
  it("problem text matches the plan wording", () => expect(pageProblemText(37, "m", "missing")).toBe("page 37: medium size missing"));
});

describe("moves", () => {
  it("moves only keys under the folder and keeps the rest of the name", () => {
    const from = `magazine/${ISSUE}/ab12cd34/`;
    expect(planMove([page, page, `magazine/${ISSUE}/other/x.webp`], from, "magazine-trash/ff00/")).toEqual([
      { from: page, to: "magazine-trash/ff00/p0001-l.webp" },
    ]);
    expect(() => planMove([page], from, from)).toThrow();
    expect(() => planMove([page], "post-images/", "magazine-trash/x/")).toThrow();
  });
  it("finds the shared folder or none", () => {
    expect(commonFolder([page, page.replace("-l", "-m")])).toBe(`magazine/${ISSUE}/ab12cd34/`);
    expect(commonFolder([page, `magazine/${ISSUE}/zz/p.webp`])).toBeNull();
  });
  it("random folders are 16 hex characters", () => expect(randomFolder()).toMatch(/^[0-9a-f]{16}$/));
  it("purge prefix is host + path, no scheme", () => {
    expect(purgePrefix("https://cdn.example.com/", `magazine/${ISSUE}/ab/`)).toBe(`cdn.example.com/magazine/${ISSUE}/ab/`);
  });
});

describe("general upload / delete functions never touch Magazine folders", () => {
  for (const f of ["s3-upload", "s3-delete"]) {
    it(f, () => {
      const src = fs.readFileSync(path.join(ROOT, `supabase/functions/${f}/index.ts`), "utf8");
      expect(src).toMatch(/function isPathAllowed[^{]*\{\s*\/\/[^\n]*\n\s*if \(isMagazineKey\(key\)\) return false;/);
    });
  }
  it("presign applies the Magazine rule and signs its cache header", () => {
    const src = fs.readFileSync(path.join(ROOT, "supabase/functions/s3-presign-upload/index.ts"), "utf8");
    expect(src).toContain("magazineUploadRule(filePath, contentType, decl.size, isAdmin)");
    expect(src).toContain("signedPutHeaders(fullUrl.host, d, cacheControl)");
  });
});
