/**
 * Admin → Marketplace, unit H (Owner, 29 Dec 2026): the Publish bar (See them, Throw away, Publish later, empty boxes),
 * the notice mistakes, the Google counter, Who can see it, the e-mail words and the versions (SQL 20261229_8290).
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) } }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock("@/components/admin/video/AdminVideoFeature", () => ({ default: () => <p>switch of the whole shop</p> }));
vi.mock("../LivePreview", () => ({ LivePreview: ({ title }: { title?: string }) => <p>{title ?? "preview"}</p> }));

import { STANDARD, type ShopPage } from "@/lib/marketplace/page";
import { DraftProvider } from "../draft";
import { GooglePage, ShopPagePage, WhoPage, WordsPage } from "../DraftPages";
import { PageVersions } from "../PageVersions";
import { PublishBar } from "../PublishBar";

let draft: ShopPage | null;
let versions: unknown[];
let mails: Record<string, unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
const show = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><DraftProvider loading={(e) => <p>{e ?? "loading"}</p>}>{ui}</DraftProvider></MemoryRouter></QueryClientProvider>,
);
const changed = (f: (p: ShopPage) => void) => { const p = structuredClone(STANDARD); f(p); return p; };

beforeEach(() => {
  draft = null; versions = []; mails = {};
  let rev = 4;
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, a?: Record<string, unknown>) => {
    if (fn === "admin_mp_page") return { data: { live: STANDARD, draft, rev, version: 1, published_at: null, versions, plan_at: null }, error: null };
    if (fn === "admin_mp_page_save") { draft = (a!._doc as ShopPage | null); return { data: ++rev, error: null }; }
    if (fn === "admin_mp_page_publish") return { data: { rev: ++rev, version: 2 }, error: null };
    if (fn === "admin_mp_page_plan") return { data: { plan_at: a!._at }, error: null };
    if (fn === "admin_mp_mails") return { data: { mails, subject: "Your photo licence from 50mm Retina World", thanks: "Thank you.", sample: { name: "Mira", photo: "Boats at dawn", preview: null, licence: "50MM-2026-000123" } }, error: null };
    if (fn === "admin_mp_mails_save") { mails = a!._mails as Record<string, unknown>; return { data: { mails, subject: "Your photo licence from 50mm Retina World", thanks: "Thank you.", sample: { name: "Mira", photo: "Boats at dawn", preview: null, licence: "50MM-2026-000123" } }, error: null }; }
    return { data: null, error: null };
  });
});

describe("the Publish bar", () => {
  it("See them lists each change old → new with its page; each has its own Undo", async () => {
    draft = changed((p) => { p.hero.title = "Photos you can license"; p.look.accent = "#0b7a4b"; });
    show(<PublishBar />);
    expect(await screen.findByText("2 changes not published")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "See them" }));
    const box = screen.getByRole("heading", { name: "What will change" }).closest("section")!;
    expect(within(box).getByText("Title of the shop")).toBeInTheDocument();
    expect(within(box).getByText("Photo Marketplace")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Shop page, Colours" })).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Undo: Title of the shop" }));
    expect(await screen.findByText("1 change not published")).toBeInTheDocument();
  });

  it("throws away a draft kept from an earlier visit, after a confirm", async () => {
    draft = changed((p) => { p.hero.title = "Kept from yesterday"; });
    show(<PublishBar />);
    fireEvent.click(await screen.findByRole("button", { name: "Throw away changes" }));
    expect(screen.getByText("Throw away 1 change?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Throw away" }));
    await waitFor(() => expect(calls("admin_mp_page_save").at(-1)).toEqual({ _doc: null, _rev: 4 }));
    expect(await screen.findByText("Everything is published")).toBeInTheDocument();
  });

  it("Publish refuses an empty Buy button by name, and shows the boxes that must not be empty", async () => {
    draft = changed((p) => { p.words.buy = ""; });
    show(<PublishBar />);
    const box = (await screen.findByRole("heading", { name: "Words that must not be empty" })).closest("section")!;
    expect(within(box).getByLabelText("Buy button")).toHaveAttribute("aria-invalid", "true");
    expect(within(box).getByText("The Buy button needs a word. Publish waits for it.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("admin_mp_page_publish")).toHaveLength(0);
  });

  it("plans the publish for a day and a time in India, and shows the plan", async () => {
    draft = changed((p) => { p.hero.title = "Festival"; });
    show(<PublishBar />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish later" }));
    fireEvent.click(screen.getByLabelText("Time in India"));
    fireEvent.change(await screen.findByLabelText("Hour"), { target: { value: "18" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    fireEvent.click(screen.getByRole("button", { name: "Plan it" }));
    await waitFor(() => expect(calls("admin_mp_page_plan")).toHaveLength(1));
    const at = String(calls("admin_mp_page_plan")[0]!._at);
    expect(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at))).toBe("18:30");
    expect(await screen.findByText(/Publishes by itself on .*, 18:30, India time/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the plan" }));
    await waitFor(() => expect(calls("admin_mp_page_plan").at(-1)).toEqual({ _at: null }));
  });
});

describe("mistakes at their box", () => {
  it("the notice: last day before the first day, a button to another website", async () => {
    draft = changed((p) => { p.notice.from = "2027-01-10"; p.notice.to = "2027-01-05"; p.notice.to_page = "https://othersite.com"; });
    show(<ShopPagePage tab="notice" onTab={() => undefined} />);
    expect(await screen.findByText("Last day is before the first day.")).toBeInTheDocument();
    expect(screen.getByLabelText("The button opens")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Only a page of this site, such as /marketplace/collections.")).toBeInTheDocument();
  });
  it("the Google title counts its letters and turns red past 60", async () => {
    show(<GooglePage />);
    const box = await screen.findByLabelText("Title");
    expect(screen.getByText(`${STANDARD.seo.title.length} of 60 letters.`)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "Photo Marketplace: licences for photos by real photographers in India" } });
    expect(screen.getByText("69 of 60 letters. Google cuts the end.")).toBeInTheDocument();
    expect(box).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Who can see it", () => {
  it("says which control works at once and which after Publish", async () => {
    show(<WhoPage />);
    const whole = (await screen.findByRole("heading", { name: "The whole shop" })).closest("section")!;
    expect(within(whole).getByText("Works at once")).toBeInTheDocument();
    const parts = screen.getByRole("heading", { name: "Parts of the shop" }).closest("section")!;
    expect(within(parts).getByText("After Publish")).toBeInTheDocument();
    fireEvent.change(within(parts).getByRole("combobox", { name: "Who can use Buy" }), { target: { value: "selected" } });
    expect(within(parts).getByRole("combobox", { name: "Who can use Buy" })).toHaveValue("selected");
  });
});

describe("the e-mail words", () => {
  it("shows the e-mail with the admin's words filled, saves them, and the photographer messages are there too", async () => {
    show(<WordsPage />);
    const words = await screen.findByLabelText("Words");
    fireEvent.change(words, { target: { value: "Thank you, {name}. Your licence number is {licence}." } });
    const look = screen.getByRole("group", { name: "The e-mail" });
    expect(within(look).getByText("Thank you, Mira. Your licence number is 50MM-2026-000123.")).toBeInTheDocument();
    expect(within(look).getByText("Download the photo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_mp_mails_save")).toHaveLength(1));
    expect((calls("admin_mp_mails_save")[0]!._mails as Record<string, { body: string }>).buyer.body).toBe("Thank you, {name}. Your licence number is {licence}.");
    fireEvent.change(screen.getByRole("combobox", { name: "Which e-mail" }), { target: { value: "rejected" } });
    expect(screen.getByRole("heading", { name: "Message to the photographer" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "The message" })).getByText("Your photo was not accepted")).toBeInTheDocument();
  });
});

describe("versions", () => {
  it("say what changed, Same as now, and Look", async () => {
    versions = [
      { id: 3, at: "2026-12-29T03:40:00Z", note: null, by: null, same: true, changed: ["hero.title"] },
      { id: 2, at: "2026-12-28T15:45:00Z", note: null, by: null, same: false, changed: ["hero.title", "look.accent", "sections#2"] },
      { id: 1, at: "2026-12-24T04:30:00Z", note: null, by: null, same: false, changed: ["notice.on=false"] },
    ];
    show(<PageVersions onError={() => undefined} />);
    expect(await screen.findByText("Shown now")).toBeInTheDocument();
    expect(screen.getByText("Same as now")).toBeInTheDocument();
    expect(screen.getByText("Title, button colour and 2 sections changed")).toBeInTheDocument();
    expect(screen.getByText("Notice bar turned off")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Look at the version/ })).toHaveLength(2);
  });
});
