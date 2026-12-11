/**
 * People You May Know — the ✕ "Not interested" (Owner 11 Dec 2026: "Fix both").
 *
 * ONE place that remembers a dismissed person on the server (SQL 20261211_7950,
 * dismiss_suggestion), so the person does not come back on the next app open.
 * Fire-and-forget: the card is already hidden on screen, and a lane without
 * 7950 simply answers "function does not exist", which changes nothing the
 * member sees.
 */
import { supabase } from "@/integrations/supabase/client";

export function rememberDismissedSuggestion(personId: string): void {
  if (!personId) return;
  void supabase
    .rpc("dismiss_suggestion" as never, { _person: personId } as never)
    .then(({ error }) => {
      if (error) console.warn("dismiss_suggestion:", error.message);
    });
}
