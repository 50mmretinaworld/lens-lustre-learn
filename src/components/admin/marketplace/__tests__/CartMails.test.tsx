/** Owner 29 Dec 2026: cart reminder emails: the Admin page (SQL 20261229_8250) and the link "Stop these emails". */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
import { CartMailsPage } from "../CartMailsPage";
import { fillMail } from "@/lib/marketplace/cartMail";
import MarketplaceCartEmails from "@/pages/MarketplaceCartEmails";

const doc = {
  on: true, days: 15, photos: 2,
  words: {
    drop: { subject: "Price dropped on {photos} in your cart", line: "{Photos} you kept cost less now." },
    offer: { subject: "{code}: {percent}% off the photos in your cart", line: "A new coupon works on photos in your cart." },
    wait: { subject: "Your cart is waiting", line: "You kept these photos. They are still on sale." },
  },
};
const samples = ["Misty Hills", "River Boat", "Old Fort"].map((title, i) => ({ title, by: "Asha Rao", preview: null, currency: "inr", price: 34900 + i * 100, before: 43700, coupon: 27920 }));
const person = "0b5c7f0e-1111-4222-8333-444455556666";

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation((fn: string, a: { _doc?: object; _stop?: boolean | null }) => Promise.resolve({
    error: null,
    data: fn === "admin_mp_cart_mail" ? { ...doc, samples } : fn === "admin_mp_cart_mail_save" ? { ...a._doc, samples } : fn === "mp_cart_mail_choice" ? (a._stop ? "stopped" : "on") : null,
  }));
});
const page = () => render(<CartMailsPage />);

describe("Admin · Marketplace · Cart emails", () => {
  it("fills the words as the database does", () => {
    expect(fillMail("{photos}, {Photos}", 1)).toBe("1 photo, One photo");
    expect(fillMail("{Photos}, {code} {percent}%", 12)).toBe("12 photos, SPRING20 20%");
  });
  it("shows the email of each kind with old and new prices", async () => {
    page();
    const mail = await screen.findByRole("group", { name: "The email" });
    expect(mail).toHaveTextContent("Price dropped on 2 photos in your cart");
    expect(mail).toHaveTextContent("Two photos you kept cost less now.");
    expect(within(mail).getAllByText("₹437")).toHaveLength(2);
    expect(mail).not.toHaveTextContent("Old Fort");
    fireEvent.click(screen.getByRole("button", { name: "New offer" }));
    expect(mail).toHaveTextContent("SPRING20: 20% off the photos in your cart");
    fireEvent.click(screen.getByRole("button", { name: "Cart is waiting" }));
    expect(mail.querySelector("s")).toBeNull();
  });
  it("saves all of it, refuses a wrong number, and says what will happen", async () => {
    page();
    const days = await screen.findByLabelText("Every how many days"), save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.change(days, { target: { value: "0" } });
    fireEvent.click(save);
    expect(await screen.findByText(/a whole number from 1 to 90/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(1);
    fireEvent.change(days, { target: { value: "1" } });
    expect(screen.getByRole("status")).toHaveTextContent("one email every 1 day, with all the news in it.");
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Cheaper: {photos}" } });
    fireEvent.click(save);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_mp_cart_mail_save", { _doc: { ...doc, days: 1, words: { ...doc.words, drop: { ...doc.words.drop, subject: "Cheaper: {photos}" } } } }));
    await waitFor(() => expect(save).toBeDisabled());
    fireEvent.click(screen.getByRole("switch", { name: "Send cart emails" }));
    expect(screen.getByRole("status")).toHaveTextContent("Cart emails are off. Nobody gets one.");
  });
  it("sends the open kind as a test, with words that are not saved yet", async () => {
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Cart is waiting" }));
    fireEvent.change(screen.getByLabelText(/First line/), { target: { value: "Still here" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a test" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_mp_cart_mail_test", { _kind: "wait", _doc: { ...doc, words: { ...doc.words, wait: { ...doc.words.wait, line: "Still here" } } } }));
  });
});

describe("Stop these emails", () => {
  const open = (q: string) => render(<HelmetProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/marketplace/cart-emails" + q]}><MarketplaceCartEmails /></MemoryRouter></QueryClientProvider></HelmetProvider>);
  it("opening the link stops nothing, the button does, and they can come back", async () => {
    open("?key=" + person);
    fireEvent.click(await screen.findByRole("button", { name: "Stop these emails" }));
    expect(rpc.mock.calls.map((c) => c[1]._stop)).toEqual([null, true]);
    expect(await screen.findByText("Stopped. You get no more emails about your cart.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send them again" }));
    expect(await screen.findByRole("button", { name: "Stop these emails" })).toBeInTheDocument();
  });
  it("a broken link asks the database nothing", () => {
    open("?key=x");
    expect(screen.getByText(/This link is not complete/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
});
