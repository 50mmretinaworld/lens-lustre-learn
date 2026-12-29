/**
 * Files for the accountant (Admin → Orders, Prices and money; SQL 20261229_8270). Plain CSV that Excel and Google Sheets
 * open: UTF-8 with a BOM (₹ stays ₹), commas, quotes doubled.
 *
 * SAFE AGAINST SPREADSHEET FORMULAS: a buyer may call themselves "=HYPERLINK(...)". A TEXT cell that starts with = + - @,
 * a tab or a return gets a ' in front, so the spreadsheet shows it as words and never runs it. Numbers are written as
 * numbers (a refund of -5.00 stays a number).
 */
import { saveBlob } from "@/lib/saveFile";

export type CsvValue = string | number | null | undefined;

export function csvCell(v: CsvValue): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(head: string[], rows: CsvValue[][]): string {
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Smallest unit → a plain number with 2 decimals (paise → rupees, cents → dollars). */
export const csvMoney = (minor: number | null | undefined): number | null => (minor == null ? null : Math.round(Number(minor)) / 100);

export async function downloadCsv(name: string, text: string): Promise<void> {
  await saveBlob(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }), name);
}
