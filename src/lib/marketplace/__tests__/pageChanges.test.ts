/** Admin → Marketplace: what waits for Publish, what Publish refuses, what a version changed (items 15 28 29 64 72). */
import { describe, expect, it } from "vitest";
import { fillWords, NEWS_WORDS } from "../adminPage";
import { STANDARD, type ShopPage } from "../page";
import { changeList, noticeProblems, pageProblems, undoOne, valueText, versionWords } from "../pageChanges";

const page = (change: (p: ShopPage) => void) => { const p = structuredClone(STANDARD); change(p); return p; };

describe("what waits for Publish", () => {
  it("names each change, old and new, and the page that holds it", () => {
    const doc = page((p) => { p.hero.title = "Photos you can license"; p.words.buy = ""; p.look.accent = "#0b7a4b"; });
    const list = changeList(STANDARD, doc);
    expect(list.map((c) => [c.what, valueText(c.was), valueText(c.now), c.page])).toEqual([
      ["Title of the shop", "Photo Marketplace", "Photos you can license", "Shop page, Top"],
      ["Button colour", "#d9380f", "#0b7a4b", "Shop page, Colours"],
      ["Buy button", "Buy licence", "empty", "Words and pages"],
    ]);
    expect(list.map((c) => c.to)).toEqual(["/admin/mp_page", "/admin/mp_page?part=look", "/admin/mp_words"]);
  });
  it("a row of a list is one change with its own name; a new order is one change", () => {
    const one = page((p) => { p.sections[2].on = false; p.cats[0].name = "Wild"; });
    expect(changeList(STANDARD, one).map((c) => c.what)).toEqual(["Show Collections", "Name of the category Wild"]);
    const moved = page((p) => { p.sections = [p.sections[1], p.sections[0], ...p.sections.slice(2)]; });
    expect(changeList(STANDARD, moved).map((c) => c.what)).toEqual(["Order of the page"]);
  });
  it("takes back one change and leaves the others", () => {
    const doc = page((p) => { p.hero.title = "New"; p.words.buy = "Get it"; });
    const back = undoOne(doc, STANDARD, "hero.title");
    expect(back.hero.title).toBe("Photo Marketplace");
    expect(back.words.buy).toBe("Get it");
    expect(changeList(STANDARD, back)).toHaveLength(1);
  });
});

describe("what Publish refuses", () => {
  it("names the empty boxes, a notice that ends before it starts and a button to another website", () => {
    const doc = page((p) => { p.words.buy = " "; p.seo.title = ""; p.notice.from = "2027-01-10"; p.notice.to = "2027-01-05"; p.notice.to_page = "https://othersite.com"; });
    expect(pageProblems(doc)).toEqual([
      "Buy button is empty", "Google title is empty", "Notice bar: the last day is before the first day", "Notice bar: the button opens only a page of this site",
    ]);
    expect(noticeProblems(doc.notice)).toEqual({ to: "Last day is before the first day.", to_page: "Only a page of this site, such as /marketplace/collections." });
    expect(pageProblems(STANDARD)).toEqual([]);
    expect(noticeProblems({ ...STANDARD.notice, to_page: "//othersite.com" }).to_page).toBeTruthy();
    expect(noticeProblems({ ...STANDARD.notice, to_page: "/marketplace/collections" }).to_page).toBeUndefined();
  });
});

describe("a version in a few words", () => {
  it("as drawn", () => {
    expect(versionWords(["hero.title", "look.accent", "sections#2"])).toBe("Title, button colour and 2 sections changed");
    expect(versionWords(["notice.on=false"])).toBe("Notice bar turned off");
    expect(versionWords(null)).toBe("The first page");
    expect(versionWords(["hero.title", "hero.line", "look.font", "seo.title", "cats#1"])).toBe("Title, line below the title, heading letters and 2 more changed");
  });
});

describe("the e-mail words", () => {
  it("fill the placeholders once; a value holding a placeholder stays as it is", () => {
    expect(fillWords("Thank you, {name}. Your photo {photo} is ready. Your licence number is {licence}.", { name: "{photo}", photo: "Boats", licence: "50MM-1" }))
      .toBe("Thank you, {photo}. Your photo Boats is ready. Your licence number is 50MM-1.");
    expect(fillWords("{photo}: {reason} {name}", { photo: "Boats", reason: "Blurred" })).toBe("Boats: Blurred {name}");
    expect(fillWords(NEWS_WORDS.sold.body, { photo: "Childhood", amount: "₹0.88", day: "27 Feb 2027" })).toBe("“Childhood”, Standard licence. ₹0.88 is yours, held until 27 Feb 2027.");
  });
});
