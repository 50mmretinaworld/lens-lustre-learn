// @vitest-environment node
/** Admin → Marketplace → Google and AI → "AI answers" off: AI chat robots get no text of the shop; everyone else is unchanged. */
import { describe, expect, it } from "vitest";
import { metaFor } from "../../functions/_middleware";

const page = { title: "Photo Marketplace", body: "<main>photos</main>", jsonLd: [{ a: 1 }], noindex: false };
const AI = ["OAI-SearchBot/1.0", "Mozilla/5.0 (compatible; ChatGPT-User/1.0)", "Claude-SearchBot", "PerplexityBot/1.0"];

describe("AI answers switch", () => {
  it("off: no text, no data, noindex for AI chat robots only", () => {
    const off = { ...page, noai: true };
    for (const ua of AI) expect(metaFor(off, ua)).toMatchObject({ noindex: true, body: undefined, jsonLd: [], title: page.title });
    for (const ua of ["Googlebot/2.1", "bingbot/2.0", "Mozilla/5.0 Chrome/155", null]) expect(metaFor(off, ua)).toBe(off);
  });
  it("on: nobody is treated differently", () => {
    for (const ua of AI) expect(metaFor(page, ua)).toBe(page);
  });
});
