/**
 * A1 (2 Dec 2026): no <video> may fall back to the Android WebView's grey
 * play-icon poster. Every <video> element in src passes `poster`, through the
 * one shared helper (videoPoster / BLANK_VIDEO_POSTER in src/lib/video/blankPoster.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { videoPoster, BLANK_VIDEO_POSTER } from "@/lib/video/blankPoster";

const ROOT = join(__dirname, "..", "..", "..", "..");
function tsx(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "__tests__") tsx(p, out); }
    else if (name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

describe("every <video> has a poster (never Android's grey play icon)", () => {
  // A <video src={…}> is a member's OWN file previewed in a composer: it shows its own first
  // frame at once (a poster would HIDE that frame — the cover picker depends on it). Every other
  // <video> is streamed later (FeedVideoCard sets its source in code) and must carry a poster.
  it("each <video …> without its own src passes poster={videoPoster(…)} or poster={BLANK_VIDEO_POSTER}", () => {
    const missing: string[] = [];
    let streamed = 0;
    for (const f of tsx(join(ROOT, "src"))) {
      const s = readFileSync(f, "utf8");
      // `<video` + whitespace = a JSX element with attributes; "<video>" in a comment is skipped.
      for (const m of s.matchAll(/<video\s([\s\S]*?)\/?>/g)) {
        if (/\bsrc=\{/.test(m[1])) continue;
        streamed++;
        if (!/poster=\{(videoPoster\(|BLANK_VIDEO_POSTER)/.test(m[1])) {
          missing.push(`${f.slice(ROOT.length + 1)}:${s.slice(0, m.index).split("\n").length}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(streamed, "the feed video card is found (the scan still sees it)").toBeGreaterThan(0);
  });

  it("the stand-in is a transparent image; a real poster wins", () => {
    expect(BLANK_VIDEO_POSTER.startsWith("data:image/gif;base64,")).toBe(true);
    expect(videoPoster(null)).toBe(BLANK_VIDEO_POSTER);
    expect(videoPoster("")).toBe(BLANK_VIDEO_POSTER);
    expect(videoPoster("https://x/p.webp")).toBe("https://x/p.webp");
  });
});
