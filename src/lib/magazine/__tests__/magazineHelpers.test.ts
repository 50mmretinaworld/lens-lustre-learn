/**
 * Magazine PR-C — the pure helpers of the Admin screens (plan v3.3 §5, §7, §10.2, §10.6, §10.8).
 * The key shapes are pinned against the SAME patterns the database (20261201_7400) and the file service
 * (_shared/magazineFiles.ts, PICTURE_KEY / MUSIC_KEY) check, so a name made here is never refused there.
 */
import { describe, expect, it } from "vitest";
import {
  coverKey, musicExtOf, musicKey, MUSIC_TYPES, MUSIC_KEY_RE, pageKey, PICTURE_KEY_RE, randomHex, slugify, slugProblem, versionFolder,
} from "../keys";
import { fitLongEdge, formatBytes, issueBytes, pdfScaleFor, planSizes, softWarnings, trashBytes } from "../sizes";
import {
  autoDescription, cleanContents, contentsProblem, hasRealText, joinPdfText, pageNeedsCheck, rowForPage, tidyText,
} from "../describe";
import { md5OfBlob, md5OfBuffer } from "../md5";
import { brokenPages, pageRanges, problemLines } from "../problems";
import { chunk, planWork, sortByName } from "../work";
import { emptyForm, fieldsFromForm, formProblems } from "../form";
import { clampTrust } from "@/lib/trustNumbers";

const ISSUE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const VERSION = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
// Copied from supabase/functions/_shared/magazineFiles.ts (the file service's upload rule).
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SERVICE_PICTURE = new RegExp(`^magazine/${UUID}/[a-z0-9-]{1,64}/[a-z0-9_.-]{1,80}\\.webp$`);
const SERVICE_MUSIC = new RegExp(`^magazine/${UUID}/[a-z0-9-]{1,64}/[a-z0-9_.-]{1,80}\\.(mp3|m4a|ogg)$`);
const SERVICE_MUSIC_TYPE = /^audio\/(mpeg|mp3|mp4|x-m4a|aac|ogg)$/;

describe("key naming", () => {
  it("page keys: magazine/<issue>/<version>/p0001-l.webp, accepted by the database and the file service", () => {
    expect(pageKey(ISSUE, VERSION, 1, "l")).toBe(`magazine/${ISSUE}/${VERSION}/p0001-l.webp`);
    expect(pageKey(ISSUE, VERSION, 37, "m")).toBe(`magazine/${ISSUE}/${VERSION}/p0037-m.webp`);
    for (const s of ["l", "m", "s"] as const) {
      const k = pageKey(ISSUE, VERSION, 1000, s);
      expect(k).toMatch(PICTURE_KEY_RE);
      expect(k).toMatch(SERVICE_PICTURE);
      expect(k.startsWith(versionFolder(ISSUE, VERSION))).toBe(true);
    }
  });
  it("refuses a bad page number or id, and lower-cases ids", () => {
    expect(() => pageKey(ISSUE, VERSION, 0, "l")).toThrow();
    expect(() => pageKey(ISSUE, VERSION, 1001, "l")).toThrow();
    expect(() => pageKey("not-an-id", VERSION, 1, "l")).toThrow();
    expect(pageKey(ISSUE.toUpperCase(), VERSION, 2, "s")).toBe(`magazine/${ISSUE}/${VERSION}/p0002-s.webp`);
  });
  it("cover and music keys: random 16-hex folder + random 8-hex tag", () => {
    const c = coverKey(ISSUE);
    expect(c).toMatch(new RegExp(`^magazine/${ISSUE}/[0-9a-f]{16}/cover-[0-9a-f]{8}\\.webp$`));
    expect(c).toMatch(PICTURE_KEY_RE);
    expect(c).toMatch(SERVICE_PICTURE);
    expect(coverKey(ISSUE)).not.toBe(c);
    for (const ext of ["mp3", "m4a", "ogg"] as const) {
      const m = musicKey(ISSUE, ext);
      expect(m).toMatch(new RegExp(`^magazine/${ISSUE}/[0-9a-f]{16}/music-[0-9a-f]{8}\\.${ext}$`));
      expect(m).toMatch(MUSIC_KEY_RE);
      expect(m).toMatch(SERVICE_MUSIC);
      expect(MUSIC_TYPES[ext]).toMatch(SERVICE_MUSIC_TYPE);
    }
  });
  it("randomHex gives exactly n lowercase hex characters", () => {
    expect(randomHex(16)).toMatch(/^[0-9a-f]{16}$/);
    expect(randomHex(8, (b) => b.fill(255))).toBe("ffffffff");
  });
  it("music file endings", () => {
    expect(musicExtOf("Song.MP3")).toBe("mp3");
    expect(musicExtOf("a.b.m4a")).toBe("m4a");
    expect(musicExtOf("x.ogg")).toBe("ogg");
    expect(musicExtOf("x.wav")).toBeNull();
    expect(musicExtOf("mp3")).toBeNull();
  });
  it("web address: slugify + the database's rule", () => {
    expect(slugify("Monsoon Streets: Issue 3!")).toBe("monsoon-streets-issue-3");
    expect(slugify("  Café — Été  ")).toBe("cafe-ete");
    expect(slugify("x".repeat(100))).toHaveLength(80);
    expect(slugProblem("monsoon-2026")).toBeNull();
    expect(slugProblem("ab")).not.toBeNull();
    expect(slugProblem("Bad--Slug")).not.toBeNull();
    expect(slugProblem("-lead")).not.toBeNull();
  });
});

describe("size planning", () => {
  it("2048 / 1080 / 400 long edges, keeping the shape", () => {
    const p = planSizes({ w: 1240, h: 1754 }); // A4 at 150 dpi
    expect(p.l).toEqual({ w: 1240, h: 1754 });
    expect(p.m).toEqual({ w: 764, h: 1080 });
    expect(p.s).toEqual({ w: 283, h: 400 });
    const big = planSizes({ w: 4000, h: 3000 });
    expect(big.l).toEqual({ w: 2048, h: 1536 });
    expect(big.m).toEqual({ w: 1080, h: 810 });
    expect(big.s).toEqual({ w: 400, h: 300 });
  });
  it("never enlarges, refuses pages under 50 px", () => {
    expect(fitLongEdge({ w: 300, h: 200 }, 1080)).toEqual({ w: 300, h: 200 });
    expect(planSizes({ w: 300, h: 200 }).m).toEqual({ w: 300, h: 200 });
    expect(() => planSizes({ w: 2048, h: 40 })).toThrow(/too small/);
    expect(() => planSizes({ w: 0, h: 10 })).toThrow();
  });
  it("a PDF page is drawn with its long edge at 2048", () => {
    expect(pdfScaleFor({ w: 595, h: 842 }) * 842).toBeCloseTo(2048);
  });
  it("formats bytes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(150 * 1024 * 1024)).toBe("150 MB");
  });
  it("issue size = cover + music + live and in-progress pages only", () => {
    const issue = { id: ISSUE, live_version: "a", draft_version: "b", cover_bytes: 100, music_bytes: "50" };
    const pages = [
      { version_id: "a", bytes_l: 10, bytes_m: 5, bytes_s: 1 },
      { version_id: "b", bytes_l: "20", bytes_m: 10, bytes_s: 2 },
      { version_id: "old", bytes_l: 999, bytes_m: 999, bytes_s: 999 },
    ];
    expect(issueBytes(issue, pages)).toBe(100 + 50 + 16 + 32);
  });
  it("trash size from the snapshot", () => {
    const snap = { issue: { cover_bytes: 100, music_bytes: null }, pages: [{ bytes_l: 1, bytes_m: 2, bytes_s: 3 }] };
    expect(trashBytes("issue", snap)).toBe(106);
    expect(trashBytes("version", snap)).toBe(6);
    expect(trashBytes("issue", null)).toBe(0);
  });
  it("soft warning above 100 pages or 100 MB only", () => {
    expect(softWarnings(100, 100 * 1024 * 1024)).toEqual([]);
    expect(softWarnings(101, 0)).toHaveLength(1);
    expect(softWarnings(10, 100 * 1024 * 1024 + 1)).toHaveLength(1);
  });
});

describe("page text and automatic description", () => {
  const rows = cleanContents([
    { page: 1, title: " Editor's note " },
    { page: 12, title: "Monsoon Streets", photographer: "Rahul Sen" },
    { page: 30, title: "Night Market", photographer: "  " },
  ]);
  it("finds the story a page belongs to", () => {
    expect(rowForPage(rows, 1)?.title).toBe("Editor's note");
    expect(rowForPage(rows, 20)?.title).toBe("Monsoon Streets");
    expect(rowForPage(rows, 99)?.title).toBe("Night Market");
    expect(rowForPage([], 5)).toBeNull();
  });
  it("builds the plan's description from the contents row", () => {
    expect(autoDescription("Issue 3", rows, 12)).toBe("Photograph from ‘Monsoon Streets’ by Rahul Sen, page 12");
    expect(autoDescription("Issue 3", rows, 31)).toBe("Photograph from ‘Night Market’, page 31");
    expect(autoDescription("Issue 3", [], 4)).toBe("Page 4 of ‘Issue 3’");
    expect(autoDescription("x", [{ page: 1, title: "t".repeat(2000) }], 1).length).toBeLessThanOrEqual(1000);
  });
  it("contents rows: page ≥ 1, inside the issue, title 1–200", () => {
    expect(contentsProblem(rows, 40)).toBeNull();
    expect(contentsProblem(rows, 20)).toMatch(/page 30 does not exist/);
    expect(contentsProblem([{ page: 0, title: "a" }], null)).toMatch(/1 or more/);
    expect(contentsProblem([{ page: 1, title: "" }], null)).toMatch(/title/);
    expect(contentsProblem(Array.from({ length: 201 }, () => ({ page: 1, title: "a" })), null)).toMatch(/200/);
  });
  it("joins PDF text items with spaces and line ends", () => {
    expect(joinPdfText([{ str: "Hello" }, { str: "world", hasEOL: true }, { str: "Next   line" }])).toBe("Hello world\nNext line");
    expect(tidyText("a\n\n\n\nb")).toBe("a\n\nb");
  });
  it("real text vs picture noise", () => {
    expect(hasRealText("|| ~ . -")).toBe(false);
    expect(hasRealText("Monsoon rain")).toBe(true);
  });
  it("needs check: read from the picture, flagged, or empty", () => {
    const base = { text: "words", description: "", text_source: "pdf" as const, needs_check: false };
    expect(pageNeedsCheck(base)).toBe(false);
    expect(pageNeedsCheck({ ...base, text_source: "ocr" })).toBe(true);
    expect(pageNeedsCheck({ ...base, needs_check: true })).toBe(true);
    expect(pageNeedsCheck({ ...base, text: " " })).toBe(true);
  });
});

describe("MD5 fingerprint", () => {
  it("of known bytes", async () => {
    expect(md5OfBuffer(new TextEncoder().encode("hello"))).toBe("5d41402abc4b2a76b9719d911017c592");
    expect(md5OfBuffer(new ArrayBuffer(0))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(await md5OfBlob(new Blob(["The quick brown fox jumps over the lazy dog"]))).toBe("9e107d9d372bb6826bd81d3542a419d6");
  });
  it("of a part of a larger buffer (a view) = MD5 of just those bytes", () => {
    const all = new TextEncoder().encode("xxhelloxx");
    expect(md5OfBuffer(all.subarray(2, 7))).toBe("5d41402abc4b2a76b9719d911017c592");
  });
});

describe("problem lists", () => {
  it("shows the server's lines exactly, plus the cut-off count", () => {
    expect(problemLines({ ok: false, problems: ["Cover is missing.", "Pages missing: 4, 5"] })).toEqual(["Cover is missing.", "Pages missing: 4, 5"]);
    expect(problemLines({ ok: false, problems: ["page 3: large size missing"], more: 7 })).toEqual(["page 3: large size missing", "… and 7 more"]);
    expect(problemLines({ ok: true, problems: [] })).toEqual([]);
    expect(problemLines({ ok: false })).toEqual(["The server said no but gave no reason. Try again."]);
    expect(problemLines({ error: "Issue not found" })).toEqual(["Issue not found"]);
    expect(problemLines(null)[0]).toMatch(/No answer/);
  });
  it("finds the broken pages in the file service's lines", () => {
    expect(brokenPages(["page 37: medium size missing", "page 3: large size wrong fingerprint", "page 37: small size missing", "cover missing"])).toEqual([3, 37]);
  });
  it("page ranges", () => {
    expect(pageRanges([10, 1, 2, 3, 7, 9])).toBe("1–3, 7, 9–10");
    expect(pageRanges([])).toBe("");
  });
});

describe("Resume: which pages are done", () => {
  it("done only when confirmed AND not named broken by the re-check", () => {
    const plan = planWork(5, [
      { page_no: 1, verified_at: "t" },
      { page_no: 2, verified_at: null },
      { page_no: 3, verified_at: "t" },
      { page_no: 5, verified_at: "t" },
    ], [3]);
    expect(plan.checked).toEqual([1, 5]);
    expect(plan.redo).toEqual([2, 3]);
    expect(plan.newPages).toEqual([4]);
    expect(plan.todo).toEqual([2, 3, 4]);
  });
  it("groups and name order", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(sortByName([{ name: "page10.jpg" }, { name: "page2.jpg" }, { name: "Page1.jpg" }]).map((f) => f.name))
      .toEqual(["Page1.jpg", "page2.jpg", "page10.jpg"]);
  });
});

describe("issue form", () => {
  it("trust numbers stay inside the database's rules", () => {
    expect(clampTrust({ readers: -3, rating: 7, ratingCount: 2.7 })).toEqual({ readers: 0, rating: 5, ratingCount: 2 });
    expect(clampTrust({ readers: 63450, rating: 4.84, ratingCount: 2678 })).toEqual({ readers: 63450, rating: 4.8, ratingCount: 2678 });
  });
  it("description is required; the web address is checked until it is locked", () => {
    const f = { ...emptyForm(), title: "Issue 3", slug: "issue-3" };
    expect(formProblems(f, null, false)).toContain("Description is required.");
    const ok = { ...f, description: "About rain." };
    expect(formProblems(ok, null, false)).toEqual([]);
    expect(formProblems({ ...ok, slug: "X" }, null, false).length).toBe(1);
    expect(formProblems({ ...ok, slug: "X" }, null, true)).toEqual([]);
    expect(formProblems({ ...ok, seoTitle: "t".repeat(121) }, null, false)).toHaveLength(1);
    expect(formProblems({ ...ok, issueNumber: "0" }, null, false)).toHaveLength(1);
  });
  it("sends only the fields magazine_save knows, and no slug once locked", () => {
    const f = { ...emptyForm(), title: " T ", slug: "abc", description: "d", issueNumber: "3", contents: [{ page: 2, title: " A " }] };
    const out = fieldsFromForm(f, false);
    expect(out).toMatchObject({ title: "T", slug: "abc", issue_number: 3, contents: [{ page: 2, title: "A" }] });
    const allowed = ["slug", "issue_number", "issue_label", "title", "subtitle", "description", "cover_key", "cover_bytes", "cover_md5", "cover_w", "cover_h",
      "music_key", "music_title", "music_volume", "music_bytes", "music_md5", "admin_readers", "admin_rating", "admin_rating_count", "contents", "seo_title", "seo_description"];
    expect(Object.keys(out).filter((k) => !allowed.includes(k))).toEqual([]);
    expect(fieldsFromForm(f, true)).not.toHaveProperty("slug");
  });
});
