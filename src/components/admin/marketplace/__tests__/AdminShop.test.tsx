/** Admin → Marketplace: the draft and Publish, and the Love / Sold figures of a photo (SQL 20261228_8160, 8170, 8180). */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { price_steps: [499, 999], price_steps_usd: [900] }, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import { STANDARD, type ShopPage } from "@/lib/marketplace/page";
import { DraftProvider, useDraft } from "../draft";
import { PhotosPage } from "../PhotosPage";
import { CardDesignPage } from "../CardDesignPage";

const photo = {
  id: "27df5dbc-0000-4000-8000-000000000001", title: "Boats at dawn", description: "Varanasi", tags: ["river"], category: null, status: "live", seller_id: "s1", seller_name: "Asha Rao", seller_handle: "asha",
  preview_key: null, price_std: 499, price_ext: null, price_std_usd: null, price_ext_usd: null, original_bytes: 10, dup_of: null, review_note: null, fail_code: null,
  choice: false, pin: false, loves: 3, sold: 1, orders_paid: 1, orders_refunded: 0, past_sales: 0, price_asked: false,
};
let words: Record<string, string>;
let figures: { score: number | null; reported_sold: number | null; log: unknown[] };
/** What admin_mp_page answers as the saved draft (null = none), and a Publish that waits until `release` is called. */
let savedDraft: ShopPage | null;
let publishing: Promise<void>;
let release: () => void;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);

function Probe() {
  const d = useDraft();
  return (
    <>
      <p>changes {d.changes}</p>
      <p>title {String(d.get("hero.title"))}</p>
      <p>line {String(d.get("hero.line"))}</p>
      <p>undo {d.canUndo ? "on" : "off"}</p>
      <button onClick={d.undo}>undo</button>
      <button onClick={() => d.set("hero.title", "New words")}>change</button>
      <button onClick={() => d.set("hero.line", "Typed meanwhile")}>type</button>
      <button onClick={() => void d.publish()}>publish</button>
    </>
  );
}
const show = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DraftProvider loading={(e) => <p>{e ?? "loading"}</p>}>{ui}</DraftProvider></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  figures = { score: null, reported_sold: null, log: [] };
  savedDraft = null;
  words = {};
  publishing = Promise.resolve();
  let rev = 4;
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, a?: Record<string, unknown>) => {
    if (fn === "admin_mp_page") return { data: { live: STANDARD, draft: savedDraft, rev, version: 1, published_at: null, versions: [] }, error: null };
    if (fn === "admin_mp_page_save") return { data: ++rev, error: null };
    if (fn === "admin_mp_page_publish") { await publishing; return { data: { rev: ++rev, version: 2 }, error: null }; }
    if (fn === "admin_mp_photos") return { data: a!._ids ? [photo] : a!._status === "live" ? [photo] : [], error: null };
    if (fn === "admin_mp_photo_counts") return { data: { live: 640 }, error: null };
    if (fn === "admin_mp_find") return { data: { photos: String(a!._q).startsWith("#27") ? [{ ...photo, status: "live" }] : [], people: [], orders: [], coupons: [] }, error: null };
    if (fn === "admin_mp_figure_words") { words = { ...words, ...(a!._words as object) }; return { data: words, error: null }; }
    if (fn === "admin_mp_figures") return { data: figures, error: null };
    if (fn === "admin_mp_figures_set") {
      figures = { score: a!._score as number, reported_sold: a!._sold as number, log: [{ at: "2026-12-28T10:00:00Z", by: "Admin One", old: { score: null, reported_sold: null }, new: { score: a!._score, reported_sold: a!._sold } }] };
      return { data: null, error: null };
    }
    return { data: null, error: null };
  });
});

describe("the draft", () => {
  it("counts changes, undoes, saves before it publishes and sends the draft's own number", async () => {
    show(<Probe />);
    expect(await screen.findByText("changes 0")).toBeInTheDocument();
    fireEvent.click(screen.getByText("change"));
    expect(screen.getByText("changes 1")).toBeInTheDocument();
    fireEvent.click(screen.getByText("undo"));
    expect(screen.getByText("changes 0")).toBeInTheDocument();
    fireEvent.click(screen.getByText("change"));
    fireEvent.click(screen.getByText("publish"));
    await waitFor(() => expect(calls("admin_mp_page_publish")).toEqual([{ _rev: 5, _note: null }]));
    const saved = calls("admin_mp_page_save");
    expect(saved).toHaveLength(1);
    expect(saved[0]._rev).toBe(4);
    expect(saved[0]._doc.hero.title).toBe("New words");
  });

  it("Undo is off with nothing to take back, and never throws away an older saved draft", async () => {
    savedDraft = { ...STANDARD, hero: { ...STANDARD.hero, title: "Saved last week" } };
    show(<Probe />);
    expect(await screen.findByText("title Saved last week")).toBeInTheDocument();
    expect(screen.getByText("undo off")).toBeInTheDocument();
    fireEvent.click(screen.getByText("undo"));
    expect(screen.getByText("title Saved last week")).toBeInTheDocument();
    expect(screen.getByText("changes 1")).toBeInTheDocument();
    fireEvent.click(screen.getByText("change"));
    expect(screen.getByText("undo on")).toBeInTheDocument();
    fireEvent.click(screen.getByText("undo"));
    fireEvent.click(screen.getByText("undo"));                            // once more than there are steps
    expect(screen.getByText("title Saved last week")).toBeInTheDocument();
    expect(screen.getByText("undo off")).toBeInTheDocument();
    await waitFor(() => expect(calls("admin_mp_page_save")).toHaveLength(1), { timeout: 3000 });
    expect(calls("admin_mp_page_save")[0]._doc.hero.title).toBe("Saved last week");
  });

  it("keeps an edit made while Publish is running, and saves it afterwards with the new number", async () => {
    publishing = new Promise((r) => { release = r; });
    show(<Probe />);
    expect(await screen.findByText("changes 0")).toBeInTheDocument();
    fireEvent.click(screen.getByText("change"));
    fireEvent.click(screen.getByText("publish"));
    await waitFor(() => expect(calls("admin_mp_page_publish")).toEqual([{ _rev: 5, _note: null }]));
    fireEvent.click(screen.getByText("type"));                            // Publish has not answered yet
    release();
    await waitFor(() => expect(calls("admin_mp_page_save")).toHaveLength(2), { timeout: 3000 });
    const [, after] = calls("admin_mp_page_save");
    expect(after._rev).toBe(6);                                           // the number Publish gave back
    expect(after._doc.hero).toMatchObject({ title: "New words", line: "Typed meanwhile" });
    expect(screen.getByText("line Typed meanwhile")).toBeInTheDocument();
    expect(screen.getByText("changes 1")).toBeInTheDocument();             // the title is published, the line not yet
  });
});

describe("Card Design (Owner approved 29 Dec 2026)", () => {
  it("offers the seven shapes, Tall 4:5 first, writes the pick into the draft, and gives Auto to photos without it", async () => {
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "admin_mp_page") return { data: { live: STANDARD, draft: null, rev: 4, version: 1, published_at: null, versions: [] }, error: null };
      if (fn === "admin_mp_page_save") return { data: 5, error: null };
      if (fn === "admin_mp_card_missing") return { data: [], error: null };
      return { data: null, error: null };
    });
    show(<><CardDesignPage /><Probe /></>);
    const group = await screen.findByRole("group", { name: "Card shape" });
    const shapes = within(group).getAllByRole("button");
    expect(shapes.map((b) => b.textContent)).toEqual(["Tall 4:5", "Square", "Wide 4:3", "Tall 3:4", "Tall 2:3", "Photo 3:2", "Cinema 16:9"]);
    expect(shapes[0]).toHaveAttribute("aria-pressed", "true");
    expect(shapes[2]).toHaveStyle({ "--r": "4/3" });
    fireEvent.click(shapes[2]);
    expect(shapes[2]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("changes 1")).toBeInTheDocument();
    await waitFor(() => expect(calls("admin_mp_page_save")).toHaveLength(1), { timeout: 3000 });
    expect(calls("admin_mp_page_save")[0]._doc.card.shape).toBe("4/3");
    expect(calls("admin_mp_card_missing")).toEqual([{ _limit: 100 }]);
    expect(screen.getByText("What happens to each photo")).toBeInTheDocument();
  });
});

describe("finding a photo", () => {
  it("#27 brings the photo with its state from any tab, and opens it", async () => {
    show(<PhotosPage />);
    const box = await screen.findByRole("combobox", { name: "Find a photo" });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "#27" } });
    const hit = await screen.findByRole("option", { name: /Boats at dawn/ });
    expect(hit).toHaveTextContent("#27df5dbc");
    expect(hit).toHaveTextContent("On sale");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: "Edit photo" })).toBeInTheDocument();
    expect(calls("admin_mp_photos")).toContainEqual({ _ids: [photo.id] });
  });

  it("searches, orders and filters in the database, and says which tab holds the photos", async () => {
    show(<PhotosPage />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Order" }), { target: { value: "sold" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "-" } });
    await waitFor(() => expect(calls("admin_mp_photos").at(-1)).toMatchObject({ _status: "review", _sort: "sold", _category: "-", _offset: 0 }));
    fireEvent.click(await screen.findByRole("button", { name: "On sale: 640" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show more (639 left)" }));
    await waitFor(() => expect(calls("admin_mp_photos").at(-1)).toMatchObject({ _status: "live", _offset: 1, _limit: 60 }));
  });
});

describe("Love and Sold of a photo", () => {
  const open = async () => {
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale 640/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Boats at dawn" }));
    const box = await screen.findByRole("dialog");
    await waitFor(() => expect(within(box).getByRole("button", { name: "Save the numbers" })).toBeEnabled());
    return within(box);
  };

  it("saves the admin's numbers, a sold number only with the tick, and shows the change", async () => {
    const box = await open();
    fireEvent.change(box.getByLabelText("Love: our score"), { target: { value: "82" } });
    fireEvent.change(box.getByLabelText("Sold: reported by us"), { target: { value: "9" } });
    fireEvent.click(box.getByRole("button", { name: "Save the numbers" }));
    expect(await box.findByRole("alert")).toHaveTextContent("really made");
    expect(calls("admin_mp_figures_set")).toHaveLength(0);
    fireEvent.click(box.getByRole("checkbox", { name: /really made/ }));
    fireEvent.click(box.getByRole("button", { name: "Save the numbers" }));
    await waitFor(() => expect(calls("admin_mp_figures_set")).toEqual([{ _photo: photo.id, _score: 82, _sold: 9, _real: true }]));
    expect(await box.findByText("Love none → 82, Sold none → 9")).toBeInTheDocument();
  });

  it("the pencil changes the words on the spot, for the whole shop", async () => {
    const box = await open();
    fireEvent.change(box.getByLabelText("Love: our score"), { target: { value: "82" } });
    expect(box.getByText(/Shown as/).textContent).toBe("Shown as “Score 82”.");
    fireEvent.click(box.getByRole("button", { name: "Edit the words of Love: our score" }));
    fireEvent.change(box.getByLabelText("Name here in Admin"), { target: { value: "Love" } });
    fireEvent.change(box.getByLabelText("Before the number"), { target: { value: "" } });
    fireEvent.change(box.getByLabelText("After the number"), { target: { value: "loves" } });
    fireEvent.click(box.getByRole("button", { name: "Save the words" }));
    expect(await box.findByText("Shown as “82 loves”.")).toBeInTheDocument();
    expect(box.getByLabelText("Love")).toHaveValue("82");
    expect(calls("admin_mp_figure_words").at(-1)).toEqual({ _words: { loveName: "Love", lovePre: "", lovePost: "loves" } });
    expect(calls("admin_mp_figures_set")).toHaveLength(0);
  });

  it("takes whole numbers from 0 only", async () => {
    const box = await open();
    for (const bad of ["-1", "2.5", "many"]) {
      fireEvent.change(box.getByLabelText("Love: our score"), { target: { value: bad } });
      fireEvent.click(box.getByRole("button", { name: "Save the numbers" }));
      expect(await box.findByRole("alert")).toHaveTextContent("Whole numbers from 0");
    }
    expect(calls("admin_mp_figures_set")).toHaveLength(0);
  });
});
