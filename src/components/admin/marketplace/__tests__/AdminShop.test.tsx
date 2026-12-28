/** Admin → Marketplace: the draft and Publish, and the Love / Sold figures of a photo (SQL 20261228_8160, 8170, 8180). */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { price_steps: [499, 999], price_steps_usd: [900] }, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import { STANDARD } from "@/lib/marketplace/page";
import { DraftProvider, useDraft } from "../draft";
import { PhotosPage } from "../PhotosPage";

const photo = {
  id: "p1", title: "Boats at dawn", description: "Varanasi", tags: ["river"], category: null, status: "live", seller_id: "s1", seller_name: "Asha Rao", seller_handle: "asha",
  preview_key: null, price_std: 499, price_ext: null, price_std_usd: null, price_ext_usd: null, original_bytes: 10, dup_of: null, review_note: null, fail_code: null,
  choice: false, pin: false, loves: 3, sold: 1, orders_paid: 1, orders_refunded: 0, past_sales: 0, price_asked: false,
};
let figures: { score: number | null; reported_sold: number | null; log: unknown[] };
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);

function Probe() {
  const d = useDraft();
  return (
    <>
      <p>changes {d.changes}</p>
      <button onClick={() => d.set("hero.title", "New words")}>change</button>
      <button onClick={d.undo}>undo</button>
      <button onClick={() => void d.publish()}>publish</button>
    </>
  );
}
const show = (ui: React.ReactNode) => render(<MemoryRouter><DraftProvider loading={(e) => <p>{e ?? "loading"}</p>}>{ui}</DraftProvider></MemoryRouter>);

beforeEach(() => {
  figures = { score: null, reported_sold: null, log: [] };
  let rev = 4;
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, a?: Record<string, unknown>) => {
    if (fn === "admin_mp_page") return { data: { live: STANDARD, draft: null, rev, version: 1, published_at: null, versions: [] }, error: null };
    if (fn === "admin_mp_page_save") return { data: ++rev, error: null };
    if (fn === "admin_mp_page_publish") return { data: { rev: ++rev, version: 2 }, error: null };
    if (fn === "admin_mp_photos") return { data: [photo], error: null };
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
});

describe("Love and Sold of a photo", () => {
  const open = async () => {
    show(<PhotosPage />);
    fireEvent.click(await screen.findByRole("button", { name: /^On sale 1/ }));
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
    await waitFor(() => expect(calls("admin_mp_figures_set")).toEqual([{ _photo: "p1", _score: 82, _sold: 9, _real: true }]));
    expect(await box.findByText("Love none → 82, Sold none → 9")).toBeInTheDocument();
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
