/**
 * ONE way to ask the work desk's database functions (SQL 8130), with the server's coded refusals in plain words.
 * A file of its own because members use it too ("Report a member"): their screens must not carry the admin's desk
 * along, least of all into the iPhone app, which has no admin panel (App Store 2.5.19).
 */
import { supabase } from "@/integrations/supabase/client";

// The generated types do not know the 8130 functions yet.
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export async function deskCall<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args);
  if (error) throw new Error(deskErrorText(error.message));
  return data as T;
}

/** The server's coded refusals in plain words; anything else is shown as it came. */
export function deskErrorText(message: string): string {
  const code = /\b(DESK|MRP)-\d{3}\b/.exec(message)?.[0];
  const text: Record<string, string> = {
    "DESK-001": "Only an admin may do this.",
    "DESK-002": "This report was not found.",
    "DESK-003": "This report was already decided.",
    "DESK-004": "This report is decided on its own page.",
    "DESK-006": "Please write a reason (3 letters or more).",
    "DESK-007": "This member's account is gone or not suspended.",
    "DESK-008": "An admin cannot be suspended here.",
    "DESK-010": "The post is gone or already visible.",
    "MRP-004": "You can report five members a day. Please try again tomorrow.",
  };
  return (code && text[code]) || message;
}
