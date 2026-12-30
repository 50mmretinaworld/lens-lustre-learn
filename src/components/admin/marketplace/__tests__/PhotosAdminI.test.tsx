/**
 * Admin → Marketplace, unit I (SQL 20261229_8300): Photos (days, choose all, bulk in steps, Undo, turn down), Edit photo
 * ("Save your changes?", number and links, No category), Categories (names, delete), Search report, Collections order.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { price_steps: [499, 999], price_steps_usd: [900] }, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import { STANDARD, type ShopPage } from "@/lib/marketplace/page";
import { categoryNameProblem, editPhotos, trendWords, undoSteps } from "@/lib/marketplace/adminPage";
import { changedWords, photoForm, photoPatch } from "@/lib/marketplace/photoForm";
import { photoDecisionsFor, photoSize, type AdminPhotoRow } from "@/lib/marketplace/photos";
import { lastSearch, rememberSearch, SALE_WINDOW_MS } from "@/lib/marketplace/searchTrail";
import { DraftProvider } from "../draft";
import { PhotosPage } from "../PhotosPage";
import { CategoriesPage } from "../CategoriesPage";
import { SearchReportBox } from "../SearchReport";
import CollectionsTab from "../CollectionsTab";

const id = (n: number) => `27df5dbc-0000-4000-8000-${String(n).padStart(12, "0")}`;
const photo = (n: number, over: Partial<AdminPhotoRow> = {}) => ({
  id: id(n), title: `Photo ${n}`, description: "", tags: [], category: "travel", status: "live", seller_id: "s1", seller_name: "Asha Rao", seller_handle: "asha",
  preview_key: null, price_std: 499, price_ext: null, price_std_usd: null, price_ext_usd: null, original_bytes: 14_200_000, width: 6000, height: 4000,
  created_at: "2026-12-28T06:00:00Z", dup_of: null, review_note: null, fail_code: null,
  choice: false, pin: false, loves: 0, sold: 0, orders_paid: 0, orders_refunded: 0, past_sales: 0, price_asked: false, ...over,
});
const page: ShopPage = { ...STANDARD, cats: [{ id: "travel", name: "Travel", icon: "camera", photo: "", on: true }, { id: "test", name: "Test", icon: "camera", photo: "", on: true }] };
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1] as Record<string, unknown>);
let answers: Record<string, (a: Record<string, unknown>) => unknown>;
const show = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DraftProvider loading={(e) => <p>{e ?? "loading"}</p>}><div className="mpa">{ui}</div></DraftProvider></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  sessionStorage.clear();
  rpc.mockReset();
  let rev = 4;
  answers = {
    admin_mp_page: () => ({ live: page, draft: null, rev, version: 1, published_at: null, versions: [] }),
    admin_mp_page_save: () => ++rev,
    admin_mp_photos: (a) => (a._ids ? (a._ids as string[]).map((x) => photo(Number(x.slice(-12)))) : a._status === "live" ? [photo(1), photo(2)] : []),
    admin_mp_photo_counts: () => ({ live: 450 }),
    admin_mp_photo_ids: () => Array.from({ length: 450 }, (_, i) => id(i + 1)),
    admin_mp_photos_bulk: (a) => ({ done: (a._ids as string[]).length, failed: [],
      before: (a._ids as string[]).map((x) => ({ id: x, category: Number(x.slice(-1)) % 2 ? "travel" : null, choice: false, pin: false, status: "live" })) }),
    admin_mp_figures: () => ({ score: null, reported_sold: null, log: [] }),
    admin_mp_figure_words: () => ({}),
  };
  rpc.mockImplementation(async (fn: string, a: Record<string, unknown> = {}) => {
    const f = answers[fn];
    return f ? { data: f(a), error: null } : { data: null, error: null };
  });
});

describe("the small rules", () => {
  it("names the changed fields, takes the category off, and knows what may be turned down", () => {
    const row = photo(1) as unknown as AdminPhotoRow;
    const f = { ...photoForm(row), title: "New", category: "" };
    expect(photoPatch(row, f)).toEqual({ title: "New", category: null });
    expect(changedWords(photoPatch(row, f))).toBe("You changed the title and the category.");
    expect(changedWords(photoPatch(row, { ...f, choice: true }))).toBe("You changed the title, the category and Editor's choice.");
    expect(changedWords({})).toBe("");
    // SQL 20261230_8380: the state, and the reason of a hidden photo
    expect(photoPatch(row, { ...photoForm(row), state: "sold_out" })).toEqual({ state: "sold_out" });
    expect(photoPatch(row, { ...photoForm(row), state: "hidden", reason: " A copy. " })).toEqual({ state: "hidden", reason: "A copy." });
    expect(photoPatch(row, { ...photoForm(row), reason: "not hidden, so not sent" })).toEqual({});
    expect(undoSteps("hidden", [{ id: "a", category: null, choice: false, pin: false, status: "live", state: "sold_out" }, { id: "b", category: null, choice: false, pin: false, status: "hidden", state: "hidden", reason: "A copy." }]))
      .toEqual([{ ids: ["a"], patch: { state: "sold_out" } }, { ids: ["b"], patch: { state: "hidden", reason: "A copy." } }]);
    expect(photoDecisionsFor("hidden")).toEqual([]);
    expect(photoSize(row)).toBe("6000 × 4000 px, 14.2 MB");
  });
  it("puts photos back in groups of the same earlier value", () => {
    const before = [{ id: "a", category: "travel", choice: true, pin: false, status: "live" }, { id: "b", category: null, choice: false, pin: false, status: "hidden" }, { id: "c", category: "travel", choice: true, pin: false, status: "review" }];
    expect(undoSteps("category", before)).toEqual([{ ids: ["a", "c"], patch: { category: "travel" } }, { ids: ["b"], patch: { category: null } }]);
    expect(undoSteps("choice", before)).toEqual([{ ids: ["a", "c"], patch: { choice: true } }, { ids: ["b"], patch: { choice: false } }]);
    expect(undoSteps("hidden", before)).toEqual([{ ids: ["a"], patch: { hidden: false } }, { ids: ["b"], patch: { hidden: true } }]);
  });
  it("sends many photos in steps of 200 and marks the rest when a step fails", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => id(i + 1));
    const r = await editPhotos(ids, { choice: true });
    expect(calls("admin_mp_photos_bulk").map((c) => (c._ids as string[]).length)).toEqual([200, 200, 50]);
    expect(r.done).toBe(450);
    expect(r.before).toHaveLength(450);
    rpc.mockClear();
    let n = 0;
    answers.admin_mp_photos_bulk = (a) => { if (++n === 2) throw new Error("MP-EDIT-008: choose 1 to 200 photos"); return { done: (a._ids as string[]).length, failed: [], before: [] }; };
    rpc.mockImplementation(async (fn: string, a: Record<string, unknown> = {}) => { try { return { data: answers[fn]?.(a) ?? null, error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message } }; } });
    const s = await editPhotos(ids, { pin: true });
    expect(s.done).toBe(200);
    expect(s.failed).toHaveLength(250);
  });
  it("words of names and trends", () => {
    expect(categoryNameProblem("  ")).toBe("Give it a name.");
    expect(categoryNameProblem("!!!")).toBe("A name needs letters.");
    expect(categoryNameProblem("Café 2")).toBeNull();
    expect(categoryNameProblem("চিত্র")).toBeNull();
    expect(trendWords(84, 65)).toBe("up 29%");
    expect(trendWords(40, 42)).toBe("down 5%");
    expect(trendWords(5, 0)).toBe("new");
  });
  it("keeps the searched word of this tab for 3 hours, never a photo number or a search that found nothing", () => {
    rememberSearch("#27df", true, 1000);
    expect(lastSearch(1000)).toBeNull();
    rememberSearch("Tiger", false, 1000);
    expect(lastSearch(1000)).toBeNull();
    rememberSearch(" Tiger ", true, 1000);
    expect(lastSearch(1000 + SALE_WINDOW_MS)).toBe("tiger");
    expect(lastSearch(1001 + SALE_WINDOW_MS)).toBeNull();
  });
});

describe("Photos", () => {
  it("never mixes the photos of two tabs, also when the end of the list is in view while the new tab loads", async () => {
    vi.stubGlobal("IntersectionObserver", class { constructor(private f: (e: { isIntersecting: boolean }[]) => void) {} observe() { this.f([{ isIntersecting: true }]); } disconnect() { /* nothing to stop */ } });
    try {
      answers.admin_mp_photos = (a) => (a._status === "review" ? [photo(9, { status: "review" })] : a._offset ? [] : [photo(1), photo(2)]);
      answers.admin_mp_photo_counts = () => ({ review: 1, live: 40 });
      show(<PhotosPage />);
      expect(await screen.findByText("Photo 9")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^On sale/ }));
      expect(await screen.findByText("Photo 1")).toBeInTheDocument();
      expect(screen.queryByText("Photo 9")).toBeNull();
      expect(calls("admin_mp_photos").filter((c) => c._status === "live")[0]._offset ?? 0).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });
  it("chooses every photo that fits (not only the loaded ones), changes them in steps and puts them back with Undo", async () => {
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose all 450" }));
    expect(await screen.findByText("450 of 450 chosen")).toBeInTheDocument();
    expect(calls("admin_mp_photo_ids").at(-1)).toMatchObject({ _status: "live" });
    const bar = screen.getByRole("group", { name: "Chosen photos" });
    fireEvent.change(within(bar).getByRole("combobox", { name: "Change category" }), { target: { value: "" } });
    expect(await screen.findByText("Category of 450 photos taken off.")).toBeInTheDocument();
    expect(calls("admin_mp_photos_bulk").map((c) => (c._ids as string[]).length)).toEqual([200, 200, 50]);
    expect(calls("admin_mp_photos_bulk")[0]._patch).toEqual({ category: null });
    rpc.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Undone: 450 photos are back as before.")).toBeInTheDocument();
    const back = calls("admin_mp_photos_bulk");
    expect(back.map((c) => c._patch)).toEqual(expect.arrayContaining([{ category: "travel" }, { category: null }]));
    expect(back.reduce((k, c) => k + (c._ids as string[]).length, 0)).toBe(450);
  }, 20_000);
  it("says 2 of 450 chosen, offers all drawn actions, and turns down only after a reason", async () => {
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Choose Photo 1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose Photo 2" }));
    const bar = await screen.findByRole("group", { name: "Chosen photos" });
    expect(within(bar).getByText("2 of 450 chosen")).toBeInTheDocument();
    for (const b of ["Choose all 450", "First place", "Editor's choice on", "Editor's choice off", "Turn down"]) expect(within(bar).getByRole("button", { name: b })).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "Editor's choice off" }));
    expect(await screen.findByText("Editor's choice off for 2 photos.")).toBeInTheDocument();
    expect(calls("admin_mp_photos_bulk").at(-1)).toEqual({ _ids: [id(1), id(2)], _patch: { choice: false } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose Photo 1" }));
    fireEvent.click(within(await screen.findByRole("group", { name: "Chosen photos" })).getByRole("button", { name: "Turn down" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Turn down" }));
    expect(await within(dlg).findByText("Write the reason. The photographers see it.")).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Reason (shown to them)"), { target: { value: "Blurred" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Turn down" }));
    expect(await screen.findByText(/1 photo turned down\. This cannot be undone here\./)).toBeInTheDocument();
    expect(calls("admin_mp_photos_bulk").at(-1)).toEqual({ _ids: [id(1)], _patch: { reject: "Blurred" } });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  }, 20_000);
  it("an empty tab shows no Choose all; the cards say who, when, category and size; days go to the database", async () => {
    show(<PhotosPage />);
    expect(await screen.findByText("No photos here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose all/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^On sale/ }));
    expect(await screen.findAllByText("6000 × 4000 px, 14.2 MB", {}, { timeout: 3000 })).toHaveLength(2);
    expect(screen.getAllByText("Travel", { selector: "small" })).toHaveLength(2);
    expect(screen.getAllByText(/, 28 Dec$/).length).toBeGreaterThan(0);
    expect(calls("admin_mp_photos").at(-1)).not.toHaveProperty("_from");
    fireEvent.click(screen.getByRole("button", { name: "Upload days: All dates" }));
    fireEvent.click(await screen.findByRole("button", { name: "Last 7 days" }));
    await waitFor(() => expect(calls("admin_mp_photos").at(-1)).toHaveProperty("_from"));
    expect(calls("admin_mp_photo_counts").at(-1)).toHaveProperty("_to");
  });
});

describe("Edit photo", () => {
  it("shows number, links, size and day; asks before closing with changes; No category can be chosen again", async () => {
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Photo 1" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByRole("button", { name: "Copy the photo number #27df5dbc" })).toHaveTextContent("#27df5dbc, copy");
    expect(within(box).getByRole("link", { name: "Open in the shop" })).toHaveAttribute("href", `/marketplace/photo/${id(1)}`);
    expect(within(box).getByRole("link", { name: "Open Asha Rao" })).toHaveAttribute("href", "/admin/mp_people?person=s1");
    expect(within(box).getByText("6000 × 4000 px, 14.2 MB, added 28 Dec 2026")).toBeInTheDocument();
    expect(within(box).getByText("You can take the category off again.")).toBeInTheDocument();
    // nothing changed: Escape closes at once
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit Photo 1" }));
    const again = await screen.findByRole("dialog");
    fireEvent.change(within(again).getByLabelText("Title"), { target: { value: "Childhood by the river" } });
    fireEvent.change(within(again).getByLabelText("Category"), { target: { value: "" } });
    fireEvent.keyDown(again, { key: "Escape" });
    const ask = await within(again).findByRole("alertdialog", { name: "Save your changes?" });
    expect(within(ask).getByText("You changed the title and the category.")).toBeInTheDocument();
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(within(again).getByLabelText("Title")).toHaveValue("Childhood by the river");
    fireEvent.keyDown(again, { key: "Escape" });
    fireEvent.click(within(await within(again).findByRole("alertdialog")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_mp_photo_edit").at(-1)).toEqual({ _id: id(1), _patch: { title: "Childhood by the river", category: null } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }, 20_000);
});

describe("Edit photo: a sold photo", () => {
  it("cannot be removed for good; hidden asks for the reason the photographer reads", async () => {
    const sold = { sale: { state: "on_sale", by: null, note: null, limit: null, sold: 6 } } as Partial<AdminPhotoRow>;
    answers.admin_mp_photos = (a) => (a._ids || a._status === "live" ? [photo(1, sold)] : []);
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Photo 1" }));
    const box = within(await screen.findByRole("dialog"));
    expect(box.getByText("Sold 6 times. It cannot be deleted. Its buyers keep it.")).toBeInTheDocument();
    expect(box.queryByRole("button", { name: "Remove for good" })).toBeNull();
    fireEvent.click(within(box.getByRole("group", { name: "State" })).getByRole("button", { name: "Hidden" }));
    expect(box.getByText(/The photographer cannot put it back on sale\. Only the team can\./)).toBeInTheDocument();
    fireEvent.change(box.getByLabelText("Reason (the photographer sees it)"), { target: { value: "This photo is a copy." } });
    fireEvent.click(box.getByRole("button", { name: "Save the photo" }));
    await waitFor(() => expect(calls("admin_mp_photo_edit").at(-1)).toEqual({ _id: id(1), _patch: { state: "hidden", reason: "This photo is a copy." } }));
  }, 20_000);
});

describe("Categories", () => {
  it("says what is wrong at once, never saves an empty name, and deletes only an empty category after asking", async () => {
    answers.admin_mp_category_counts = () => ({ travel: 42 });
    show(<CategoriesPage />);
    const name = (await screen.findAllByLabelText("Name"))[0];
    expect(await screen.findByText(/^42 photos/)).toBeInTheDocument();
    expect(screen.getByText("Only a category without photos can be deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Travel" })).toBeNull();
    fireEvent.change(name, { target: { value: "" } });
    expect(screen.getByText("Give it a name.")).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "!!!" } });
    expect(screen.getByText("A name needs letters.")).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 900)));
    expect(calls("admin_mp_page_save")).toHaveLength(0);
    fireEvent.change(name, { target: { value: "Travel and places" } });
    await waitFor(() => expect((calls("admin_mp_page_save").at(-1)?._doc as ShopPage | undefined)?.cats[0].name).toBe("Travel and places"), { timeout: 2000 });
    // one row = one line (Owner, 30 Dec 2026): Delete is the bin alone, and a row without it keeps its place
    expect(screen.getByRole("button", { name: "Delete Test" }).textContent).toBe("");
    expect(screen.getByRole("button", { name: "Hide Travel and places" }).nextElementSibling).toHaveClass("mpi-nobin");
    fireEvent.click(screen.getByRole("button", { name: "Delete Test" }));
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect((calls("admin_mp_page_save").at(-1)?._doc as ShopPage).cats.map((c) => c.id)).toEqual(["travel"]), { timeout: 2000 });
  }, 20_000);
  it("offers no Delete while the true counts are unknown", async () => {
    answers.admin_mp_category_counts = () => { throw new Error("Could not find the function public.admin_mp_category_counts"); };
    rpc.mockImplementation(async (fn: string, a: Record<string, unknown> = {}) => { try { return { data: answers[fn]?.(a) ?? null, error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message } }; } });
    show(<CategoriesPage />);
    await screen.findAllByLabelText("Name");
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });
});

describe("What people search", () => {
  it("shows count, trend and sales for the chosen time, and makes a topic of a word that found nothing", async () => {
    answers.admin_mp_search_report = (a) => ({ since: "2026-10-01", top: [{ word: "tiger", times: 84, before: a._days == null ? null : 65, sales: 6 }, { word: "sunrise", times: 40, before: a._days == null ? null : 42, sales: 1 }],
      nothing: [{ word: "drone sunset", times: 9 }] });
    show(<SearchReportBox />);
    expect(await screen.findByText("84 searches, up 29%, 6 sales")).toBeInTheDocument();
    expect(screen.getByText("40 searches, down 5%, 1 sale")).toBeInTheDocument();
    expect(calls("admin_mp_search_report").at(-1)).toEqual({ _days: 30 });
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    expect(await screen.findByText("84 searches, 6 sales")).toBeInTheDocument();
    expect(calls("admin_mp_search_report").at(-1)).toEqual({ _days: null });
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(calls("admin_mp_search_report").at(-1)).toEqual({ _days: 7 }));
    expect(await screen.findByText("Found nothing")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Make a topic" }));
    await waitFor(() => expect((calls("admin_mp_page_save").at(-1)?._doc as ShopPage | undefined)?.search.topics).toContain("drone sunset"), { timeout: 2000 });
  });
});

describe("Collections", () => {
  it("shows photos, views and sold with Open in the shop, and changes order and cover", async () => {
    const coll = { id: id(70), slug: "hills-and-deserts", name: "Hills and deserts", blurb: null, shown: true, updated_at: "2026-12-28T00:00:00Z",
      photos: [{ id: id(1), title: "Dune", preview_key: null, on_sale: true }, { id: id(2), title: "Lake", preview_key: null, on_sale: true }, { id: id(3), title: "Hill", preview_key: null, on_sale: true }] };
    answers.admin_mp_collections = () => [coll];
    answers.admin_mp_collection_stats = () => ({ [id(70)]: { views: 320, sold: 5 } });
    answers.admin_mp_collection_pick = () => ({ rows: [], total: 0 });
    render(<MemoryRouter><div className="mpa"><CollectionsTab /></div></MemoryRouter>);
    expect(await screen.findByText("3 photos, 320 views, 5 sold")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Hills and deserts in the shop" })).toHaveAttribute("href", "/marketplace/collections/hills-and-deserts");
    fireEvent.click(screen.getByRole("button", { name: "Edit Hills and deserts" }));
    const order = await screen.findByRole("list", { name: "Order of the photos" });
    expect(within(order).getByText("Cover")).toBeInTheDocument();
    fireEvent.click(within(order).getByRole("button", { name: "Make Hill the cover" }));
    fireEvent.click(within(order).getByRole("button", { name: "Move Dune on" }));
    fireEvent.click(screen.getByRole("button", { name: "Save collection" }));
    await waitFor(() => expect(calls("admin_mp_collection_save").at(-1)).toMatchObject({ _photos: [id(3), id(2), id(1)] }));
  });
});
