/**
 * Messages from the team (item 44, drawing s-sell): price questions, turned down, removed, taken out of the shop and new
 * seller agreements, newest first, each with its date (mp_my_team_news, SQL 20261229_8340). An open price question has
 * Answer, which opens the same yes / no as on the photo's card.
 */
import { useState } from "react";
import { PriceQuestion } from "@/components/marketplace/SellerFields";
import type { TeamNews } from "@/lib/marketplace/sellPage";
import { newsWords } from "@/lib/marketplace/sellPage";

export function SellerTeamNews({ news, error, onSale, onAnswered }: { news: TeamNews[] | null; error: string | null; onSale?: ReadonlySet<string>; onAnswered: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-labelledby="mpm-news-h" className="mpm-box space-y-3">
      <h2 id="mpm-news-h" className="mpm-box-h">Messages from the team</h2>
      {error && <p className="text-sm text-muted-foreground">{error}</p>}
      {!error && news === null && <p className="text-sm text-muted-foreground" role="status">Loading</p>}
      {news?.length === 0 && <p className="text-sm text-muted-foreground">No messages from the team yet.</p>}
      {!!news?.length && (
        <ul className="mpm-news">
          {news.map((n, i) => {
            const w = newsWords(n, !!n.photo_id && !!onSale?.has(n.photo_id));
            const key = `${n.kind}-${n.ask_id ?? n.photo_id ?? n.title}-${i}`;
            const ask = n.kind === "price_asked" && n.state === "open" && n.ask_id && n.ask ? n.ask : null;
            return (
              <li key={key}>
                <div className="mpm-news-row">
                  <div className="min-w-0 flex-1">
                    <b>{w.head}</b>
                    <small>{w.line}</small>
                  </div>
                  {ask && <button type="button" className="mpm-btn" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>Answer</button>}
                </div>
                {ask && open === key && (
                  <div className="mt-2">
                    <PriceQuestion ask={{ id: n.ask_id!, price_std: ask.asked[0], price_ext: ask.asked[1], price_std_usd: ask.asked[2], price_ext_usd: ask.asked[3], note: n.note }}
                      onDone={() => { setOpen(null); onAnswered(); }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
