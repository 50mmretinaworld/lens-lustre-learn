/**
 * THE papers of one order (SQL 20261229_8330): the receipt and the licence, each a PDF of one A4 page. ONE place, used by
 * My purchases (the buyer) and Admin → Orders ("Receipt"). The database answers only the buyer of the order or an admin.
 *
 * The page is drawn on a canvas and put into the PDF as a picture: the PDF tool's own fonts know neither ₹ nor names in
 * Bengali, Hindi or Arabic, the device's fonts do. The link on the licence is a real link on top of the picture.
 *
 * The receipt shows only what the order holds. Its tax line is the one an admin wrote for the shop (words.tax); none is
 * made up. The GST Razorpay charged is inside its fee, which is our cost, so it is not on the buyer's receipt.
 */
import { SITE_DISPLAY_HOST, SITE_HOST, SITE_ORIGIN } from "@/lib/env";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { saveBlob } from "@/lib/saveFile";
import { formatMinor, type Currency } from "./money";
import { previewUrl } from "./photos";

const db = supabase as unknown as SupabaseClient;

export interface OrderPaper {
  id: string;
  title: string;
  photo_id: string | null;
  preview_key: string | null;
  licence: "standard" | "extended";
  licence_no: string;
  licence_words: { name?: string; line?: string; yes?: string[] } | null;
  currency: Currency;
  shown_minor: number;
  paid_minor: number;
  discount_pct: number;
  coupon_code: string | null;
  paid_at: string;
  status: "paid" | "released" | "refunded";
  refunded_at: string | null;
  gateway: string;
  gateway_payment_id: string | null;
  buyer_name: string | null;
  buyer_email: string | null;
  seller_name: string | null;
  tax_line: string | null;
}

export const paperDay = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const orderNo = (id: string) => `${id.slice(0, 4)}-${id.slice(4, 8)}`;
export const licenceName = (o: Pick<OrderPaper, "licence" | "licence_words">) => o.licence_words?.name || (o.licence === "standard" ? "Standard" : "Extended");
/** Where the licence can be checked. The photo number is part of it, so nobody can read through the licence numbers. */
export const licenceAddress = (o: Pick<OrderPaper, "id" | "photo_id" | "licence_no">) => `${SITE_DISPLAY_HOST}/licence/${o.licence_no}-${(o.photo_id ?? o.id).slice(0, 8)}`;

/** The lines of the receipt, in order. */
export function receiptRows(o: OrderPaper): [string, string][] {
  const rows: [string, string | null][] = [
    ["Order number", orderNo(o.id)],
    ["Paid on", paperDay(o.paid_at)],
    ["Sold by", o.seller_name ? `${o.seller_name}, through 50mm Retina World` : "50mm Retina World"],
    ["Bought by", [o.buyer_name, o.buyer_email].filter((x, i, l) => x && l.indexOf(x) === i).join(", ") || null],
    ["Photo", o.photo_id ? `${o.title}, #${o.photo_id.slice(0, 8)}` : o.title],
    ["Licence", `${licenceName(o)}, number ${o.licence_no}`],
    ["Price", formatMinor(o.shown_minor, o.currency)],
    ["Coupon", o.discount_pct > 0 ? `${o.coupon_code ?? ""} ${o.discount_pct}% off`.trim() : null],
    ["Paid", formatMinor(o.paid_minor, o.currency)],
    ["Tax", o.tax_line],
    ["Payment", o.gateway_payment_id ? `${o.gateway === "razorpay" ? "Razorpay " : ""}${o.gateway_payment_id}` : null],
    ["Money given back", o.status === "refunded" ? (o.refunded_at ? paperDay(o.refunded_at) : "Yes") : null],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]);
}

/** The words of the licence paper. */
export function licenceLines(o: OrderPaper) {
  return {
    title: `${licenceName(o)} licence`,
    facts: `No. ${o.licence_no}. Buyer: ${o.buyer_name ?? "the account it was bought with"}. Photo by ${o.seller_name ?? "a photographer of 50mm Retina World"}${o.photo_id ? `, #${o.photo_id.slice(0, 8)}` : ""}.`,
    date: `${o.title}, bought on ${paperDay(o.paid_at)}.${o.status === "refunded" ? " This licence was refunded and is not valid any more." : ""}`,
    check: `Check it at ${licenceAddress(o)}`,
    line: o.licence_words?.line ?? "",
    allows: o.licence_words?.yes ?? [],
  };
}

export async function orderPaper(orderId: string): Promise<OrderPaper> {
  const { data, error } = await db.rpc("mp_my_receipt", { _order: orderId });
  if (error) throw new Error(error.message);
  const r = data as OrderPaper;
  return { ...r, shown_minor: Number(r.shown_minor), paid_minor: Number(r.paid_minor), discount_pct: Number(r.discount_pct ?? 0) };
}

/* ── the page ──────────────────────────────────────────────────────────────────────────────────────────────────── */

const W = 1654, H = 2339, PAD = 150;                      // A4 at 200 dots an inch
const FONT = '"Inter", "Segoe UI", Roboto, "Noto Sans", sans-serif';
const INK = "#1c1c1f", SOFT = "#5f5f66", LINE = "#dcdce1", BLUE = "#1b5fc1";

/** Draws text that breaks into lines; answers the y below it. */
function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, o: { bold?: boolean; color?: string } = {}): number {
  c.font = `${o.bold ? 700 : 400} ${size}px ${FONT}`;
  c.fillStyle = o.color ?? INK;
  const lh = Math.round(size * 1.45);
  let row = "";
  const put = () => { if (row) { c.fillText(row, x, y + size); y += lh; row = ""; } };
  for (const w of text.split(/\s+/)) {
    let word = w;
    if (row && c.measureText(`${row} ${word}`).width > width) put();
    while (word.length > 1 && c.measureText(word).width > width) {         // one word longer than the line
      let n = word.length;
      while (n > 1 && c.measureText(word.slice(0, n)).width > width) n--;
      row = word.slice(0, n);
      put();
      word = word.slice(n);
    }
    row = row ? `${row} ${word}` : word;
  }
  put();
  return y;
}

function sheet(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement("canvas");
  el.width = W;
  el.height = H;
  const c = el.getContext("2d");
  if (!c) throw new Error("This browser cannot make the PDF. Please try another browser.");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, W, H);
  return [el, c];
}

/**
 * The picture for the paper. Fetched anew: the copy the page already shows was kept without the header that lets us draw
 * it. null = it did not come; the paper is still good without it.
 */
async function picture(src: string): Promise<HTMLImageElement | null> {
  try {
    const r = await fetch(src, { mode: "cors", cache: "no-store" });
    if (!r.ok) return null;
    const url = URL.createObjectURL(await r.blob());
    try {
      const i = new Image();
      i.src = url;
      await i.decode();
      return i;
    } finally { URL.revokeObjectURL(url); }
  } catch { return null; }
}

async function pdf(el: HTMLCanvasElement, link?: { url: string; y: number; h: number }): Promise<Blob> {
  const { default: JsPDF } = await import("jspdf");
  const doc = new JsPDF({ unit: "mm", format: "a4" });
  doc.addImage(el.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, 297);
  if (link) doc.link((PAD / W) * 210, (link.y / H) * 297, ((W - 2 * PAD) / W) * 210, (link.h / H) * 297, { url: link.url });
  return doc.output("blob");
}

function receiptPdf(o: OrderPaper): Promise<Blob> {
  const [el, c] = sheet();
  const wide = W - 2 * PAD;
  let y = write(c, "50mm Retina World", PAD, PAD, wide, 52, { bold: true });
  y = write(c, "Receipt for a photo licence", PAD, y + 6, wide, 30, { color: SOFT }) + 60;
  const rule = () => { c.fillStyle = LINE; c.fillRect(PAD, y, wide, 2); };
  for (const [k, v] of receiptRows(o)) {
    rule();
    const a = write(c, k, PAD, y + 24, 380, 30, { color: SOFT });
    const b = write(c, v, PAD + 420, y + 24, wide - 420, 30, { bold: k === "Paid" });
    y = Math.max(a, b) + 20;
  }
  rule();
  write(c, SITE_HOST, PAD, H - PAD - 30, wide, 26, { color: SOFT });
  return pdf(el);
}

async function licencePdf(o: OrderPaper): Promise<Blob> {
  const src = previewUrl(o.preview_key);
  const img = src ? await picture(src) : null;
  const [el, c] = sheet();
  const wide = W - 2 * PAD;
  const t = licenceLines(o);
  let y = write(c, "50mm Retina World", PAD, PAD, wide, 40, { bold: true }) + 40;
  if (img?.naturalWidth) {
    const k = Math.min(wide / img.naturalWidth, 900 / img.naturalHeight);
    c.drawImage(img, PAD, y, img.naturalWidth * k, img.naturalHeight * k);
    y += img.naturalHeight * k + 50;
  }
  y = write(c, t.title, PAD, y, wide, 52, { bold: true }) + 16;
  y = write(c, t.facts, PAD, y, wide, 30) + 8;
  y = write(c, t.date, PAD, y, wide, 30) + 8;
  const at = y;
  y = write(c, t.check, PAD, y, wide, 30, { color: BLUE });
  const link = { url: `${SITE_ORIGIN}${licenceAddress(o).slice(SITE_DISPLAY_HOST.length)}`, y: at, h: y - at };
  y += 36;
  if (t.line) y = write(c, t.line, PAD, y, wide, 30, { bold: true }) + 12;
  for (const l of t.allows) {
    c.fillStyle = INK;
    c.beginPath();
    c.arc(PAD + 10, y + 21, 5, 0, 7);
    c.fill();
    y = write(c, l, PAD + 40, y, wide - 40, 28) + 10;
  }
  return pdf(el, link);
}

/** Makes the receipt and saves it on the device (in the apps: the share list). */
export async function openReceipt(orderId: string): Promise<void> {
  const o = await orderPaper(orderId);
  await saveBlob(await receiptPdf(o), `receipt-${orderNo(o.id)}.pdf`);
}

export async function openLicence(orderId: string): Promise<void> {
  const o = await orderPaper(orderId);
  await saveBlob(await licencePdf(o), `licence-${o.licence_no}.pdf`);
}

/* ── the check of a licence paper, open to everybody who has it ────────────────────────────────────────────────── */

export interface PaperCheck extends Pick<OrderPaper, "licence_no" | "licence" | "licence_words" | "title" | "photo_id" | "preview_key" | "seller_name"> {
  state: "valid" | "stopped";
  on_sale: boolean;
  seller_id: string | null;
  day: string;
}

/** null = there is no such licence. */
export async function checkPaper(code: string): Promise<PaperCheck | null> {
  const { data, error } = await db.rpc("mp_licence_paper", { _code: code });
  if (error) throw new Error(error.message);
  return (data as PaperCheck | null) ?? null;
}
