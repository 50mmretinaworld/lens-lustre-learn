/** Photo Marketplace: cart reminder emails (SQL 20261229_8250). Admin's settings and words, and "Stop these emails". */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency } from "./money";

const db = supabase as unknown as SupabaseClient;
async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const MAIL_KINDS = [["drop", "Price drop"], ["offer", "New offer"], ["wait", "Cart is waiting"]] as const;
export type MailKind = (typeof MAIL_KINDS)[number][0];
export interface MailWords { subject: string; line: string }
export interface MailDoc { on: boolean; days: number; photos: number; words: Record<MailKind, MailWords> }
/** A photo that is on sale now; prices in paise or cents. */
export interface MailSample { title: string; by: string; preview: string | null; currency: Currency; price: number; before: number; coupon: number }

const split = ({ samples, ...doc }: MailDoc & { samples: MailSample[] | null }) => ({ doc: doc as MailDoc, samples: samples ?? [] });
export const adminCartMail = async () => split(await call("admin_mp_cart_mail"));
export const saveCartMail = async (doc: MailDoc) => split(await call("admin_mp_cart_mail_save", { _doc: doc }));
/** To the signed-in admin's own address, with the words as they stand in the boxes. */
export const testCartMail = (kind: MailKind, doc: MailDoc) => call<null>("admin_mp_cart_mail_test", { _kind: kind, _doc: doc });

/** The link in the email works without signing in. null = the link is not known. */
export const cartMailChoice = (key: string, stop: boolean | null = null) => call<"on" | "stopped" | null>("mp_cart_mail_choice", { _key: key, _stop: stop });

const COUNT = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
/** The same words as mp_cart_mail_words in the database. */
export function fillMail(text: string, photos: number, code = "SPRING20", pct = 20): string {
  const w = photos === 1 ? " photo" : " photos";
  const marks: [string, string][] = [["{photos}", photos + w], ["{Photos}", (COUNT[photos - 1] ?? photos) + w], ["{code}", code], ["{percent}", String(pct)]];
  return marks.reduce((t, [mark, word]) => t.split(mark).join(word), text);
}
