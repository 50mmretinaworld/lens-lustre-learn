/** Admin → Marketplace: Collections order, Coupons, and Copies and reports, in the new look (approved by the Owner, 28 Dec 2026). */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { coupon_max_pct: 30 }, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import { CollectionsPage } from "../ShopDeskPages";
import CouponsTab from "../CouponsTab";
import TheftTab from "../TheftTab";

Element.prototype.scrollIntoView = () => undefined;
const coll = (id: string, name: string) => ({ id, slug: id, name, blurb: null, shown: true, updated_at: "2026-12-20T10:00:00Z", photos: [{ id: `p-${id}`, title: "Shore", preview_key: null, on_sale: true }] });
const place = (id: string, kind: string, url: string | null = "https://cdn.example.com/a.webp") => ({
  id, kind, item_id: `i-${id}`, idx: 0, distance: 2, status: "open", note: null, created_at: "2026-12-26T10:00:00Z", decided_at: null, url, there: kind === "post",
});
const group = {
  photo_id: "p1", title: "Taj at dawn", preview_key: null, photo_status: "live", seller_id: "s1", seller_name: "Meera Okafor", seller_handle: "meera.okafor",
  uploader: "u1", uploader_name: "Meera Okafor", uploader_handle: "meera_photos", licensed: false, at: "2026-12-26T10:00:00Z",
  items: [place("f1", "post"), place("f2", "story"), place("f3", "story", null)],
};
const report = (id: string, kind: string, photo: string | null, status = "new") => ({
  id, created_at: "2026-12-27T10:00:00Z", kind, status, photo_id: photo, photo_title: photo ? `Photo ${id}` : null, licence_no: null, where_url: null,
  details: "This is my photo.", contact_email: null, admin_note: null, decided_at: null, reporter: "m1", reporter_name: "Meera", reporter_handle: "meera",
  preview_key: null, seller_id: photo ? "s1" : null, seller_name: photo ? "Meera" : null, seller_handle: photo ? "meera.sells" : null,
});
let answers: Record<string, (a: Record<string, unknown>) => { data?: unknown; error?: { message: string } | null }>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
const order = () => rpc.mock.calls.map((c) => c[0] as string).filter((f) => f === "admin_mp_photo_edit" || f === "admin_mp_report_decide");
const show = (ui: React.ReactNode) => render(<MemoryRouter><div className="mpa">{ui}</div></MemoryRouter>);

beforeEach(() => {
  answers = {
    admin_mp_collections: () => ({ data: [coll("c1", "Blue Hours"), coll("c2", "Old Streets")] }),
    admin_mp_collection_pick: () => ({ data: [] }),
    admin_mp_coupons: () => ({ data: [{ id: "k1", code: "NEWYEAR15", pct: 15, starts_at: "2026-12-20T00:00:00Z", ends_at: "2099-01-05T18:29:59Z", max_uses: null, note: null, ended_at: null, created_at: "2026-12-20T00:00:00Z", accepted: 3, declined: 1, uses: 2 }] }),
    admin_mp_coupon_save: () => ({ data: "k2" }),
    admin_mp_copies: () => ({ data: [group] }),
    admin_mp_reports_list: () => ({ data: { total: 2, counts: { all: 2, new: 2 }, rows: [report("r1", "not_the_owner", "p9"), report("r2", "stolen_elsewhere", "p8")] } }),
  };
  rpc.mockReset().mockImplementation(async (fn: string, a: Record<string, unknown>) => {
    const r = answers[fn]?.(a ?? {}) ?? {};
    return { data: r.data ?? null, error: r.error ?? null };
  });
});

describe("Collections: one list", () => {
  it("moves a collection with the arrows and saves the order at once", async () => {
    show(<CollectionsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Old Streets up" }));
    await waitFor(() => expect(calls("admin_mp_collections_order")).toEqual([{ _ids: ["c2", "c1"] }]));
    expect(screen.getByRole("button", { name: "Move Old Streets up" })).toBeDisabled();
    expect(screen.queryByRole("heading", { name: "Order on the shop page" })).toBeNull();
  });
});

describe("Coupons", () => {
  it("offers a coupon with the same checks, and ends one", async () => {
    show(<CouponsTab />);
    expect(await screen.findByText("NEWYEAR15, 15%")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("3 photographers said yes, 1 said no")).toBeInTheDocument();
    expect(await screen.findByText("Largest allowed: 30%.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "spring-15" } });
    fireEvent.change(screen.getByLabelText("Discount %"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer it to photographers" }));
    expect(await screen.findByText(/The discount is 1 to 30%/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Discount %"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Uses in total"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer it to photographers" }));
    await waitFor(() => expect(calls("admin_mp_coupon_save")).toHaveLength(1));
    expect(calls("admin_mp_coupon_save")[0]).toMatchObject({ _code: "SPRING15", _pct: 15, _starts_at: null, _max_uses: 100, _note: null });
    fireEvent.click(screen.getByRole("button", { name: "End NEWYEAR15 now" }));
    await waitFor(() => expect(calls("admin_mp_coupon_end")).toEqual([{ _coupon: "k1" }]));
  });
});

describe("Copies and reports: decisions in the row", () => {
  const rowOf = async (text: string) => (await screen.findByText(text)).closest("li") as HTMLElement;

  it("shows one group with @names, one decision for all of it, and asks for a note", async () => {
    show(<TheftTab />);
    const row = within(await rowOf("Taj at dawn"));
    expect(row.getByText(/Found 3 times, all from/)).toHaveTextContent("Found 3 times, all from Meera Okafor @meera_photos, another account");
    expect(row.getByText("@meera.okafor")).toBeInTheDocument();
    expect(row.getByRole("link", { name: "Open Post 1" })).toBeInTheDocument();
    expect(row.getByRole("button", { name: "Open Story 2" })).toBeInTheDocument();
    expect(row.getByText("This story has ended")).toBeInTheDocument();
    fireEvent.click(row.getByRole("button", { name: "It is a copy: all 3" }));
    const ask = within(await screen.findByRole("dialog"));
    fireEvent.click(ask.getByRole("button", { name: "It is a copy: all 3" }));
    expect(await ask.findByRole("alert")).toHaveTextContent("Write a short note first");
    fireEvent.change(ask.getByLabelText("Note: what you saw and did"), { target: { value: "Same picture on a profile" } });
    fireEvent.click(ask.getByRole("button", { name: "It is a copy: all 3" }));
    await waitFor(() => expect(calls("admin_mp_copies_decide")).toEqual([{ _ids: ["f1", "f2", "f3"], _status: "confirmed", _note: "Same picture on a profile" }]));
  });

  it("'Choose some' decides only the pictures ticked", async () => {
    show(<TheftTab />);
    const row = within(await rowOf("Taj at dawn"));
    fireEvent.click(row.getByRole("button", { name: "Choose some" }));
    expect(row.getByRole("button", { name: "Fine: 0 chosen" })).toBeDisabled();
    fireEvent.click(row.getByLabelText("Choose Story 2"));
    fireEvent.click(row.getByRole("button", { name: "Fine: 1 chosen" }));
    const ask = within(await screen.findByRole("dialog"));
    fireEvent.change(ask.getByLabelText("Note: what you saw and did"), { target: { value: "Own picture" } });
    fireEvent.click(ask.getByRole("button", { name: "Fine: 1 chosen" }));
    await waitFor(() => expect(calls("admin_mp_copies_decide")).toEqual([{ _ids: ["f2"], _status: "dismissed", _note: "Own picture" }]));
  });

  it("reports: oldest first, searched by the database", async () => {
    show(<TheftTab />);
    await rowOf("Photo r1");
    expect(calls("admin_mp_reports_list")[0]).toMatchObject({ _status: "new", _q: null, _sort: "old" });
    fireEvent.change(screen.getByLabelText("Search the reports"), { target: { value: "50MM-2026-000123" } });
    await waitFor(() => expect(calls("admin_mp_reports_list").at(-1)).toMatchObject({ _q: "50MM-2026-000123" }));
    fireEvent.change(screen.getByLabelText("Order of the reports"), { target: { value: "new" } });
    await waitFor(() => expect(calls("admin_mp_reports_list").at(-1)).toMatchObject({ _sort: "new" }));
  });

  it("'Take off sale' hides the photo first, then closes the report as action taken", async () => {
    show(<TheftTab />);
    const row = within(await rowOf("Photo r1"));
    fireEvent.change(row.getByLabelText("Note about Photo r1"), { target: { value: "Owner proved it" } });
    fireEvent.click(row.getByRole("button", { name: "Take off sale" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take off sale" }));
    await waitFor(() => expect(calls("admin_mp_report_decide")).toEqual([{ _id: "r1", _status: "actioned", _note: "Owner proved it" }]));
    expect(calls("admin_mp_photo_edit")).toEqual([{ _id: "p9", _patch: { state: "hidden", reason: "Somebody reported this photo. Our team is looking at it." } }]);
    expect(order()).toEqual(["admin_mp_photo_edit", "admin_mp_report_decide"]);
  });

  it("does not close the report when hiding fails, but goes on when the photo is not on sale anyway", async () => {
    answers.admin_mp_photo_edit = () => ({ error: { message: "MP-ADMIN-001: admins only" } });
    show(<TheftTab />);
    let row = within(await rowOf("Photo r1"));
    fireEvent.change(row.getByLabelText("Note about Photo r1"), { target: { value: "Owner proved it" } });
    fireEvent.click(row.getByRole("button", { name: "Take off sale" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take off sale" }));
    expect(await row.findByRole("alert")).toHaveTextContent("Admins only");
    expect(calls("admin_mp_report_decide")).toHaveLength(0);

    answers.admin_mp_photo_edit = () => ({ error: { message: "MP-EDIT-003: this photo cannot be edited now" } });
    row = within(await rowOf("Photo r1"));
    fireEvent.click(row.getByRole("button", { name: "Take off sale" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Take off sale" }));
    await waitFor(() => expect(calls("admin_mp_report_decide")).toEqual([{ _id: "r1", _status: "actioned", _note: "Owner proved it" }]));
  });

  it("'Keep on sale' closes with no action; a report about use elsewhere gets 'Action taken'; 'Looking at it' needs no confirmation", async () => {
    show(<TheftTab />);
    const one = within(await rowOf("Photo r1"));
    fireEvent.change(one.getByLabelText("Note about Photo r1"), { target: { value: "Seller showed the RAW file" } });
    fireEvent.click(one.getByRole("button", { name: "Keep on sale" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep on sale" }));
    await waitFor(() => expect(calls("admin_mp_report_decide")).toEqual([{ _id: "r1", _status: "rejected", _note: "Seller showed the RAW file" }]));
    expect(calls("admin_mp_photo_edit")).toHaveLength(0);

    const two = within(await rowOf("Photo r2"));
    expect(two.queryByRole("button", { name: "Take off sale" })).toBeNull();
    expect(two.getByRole("button", { name: "Action taken" })).toBeInTheDocument();
    fireEvent.change(two.getByLabelText("Note about Photo r2"), { target: { value: "Wrote to the site" } });
    fireEvent.click(two.getByRole("button", { name: "Looking at it" }));
    await waitFor(() => expect(calls("admin_mp_report_decide")).toContainEqual({ _id: "r2", _status: "in_review", _note: "Wrote to the site" }));
  });
});
