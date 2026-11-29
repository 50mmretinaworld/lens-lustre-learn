# SEO rules — how 50mmretina.com must answer Google

Current (Owner approval 29 Nov 2026, bug list item 22). Every rule has a test in
`src/__tests__/seoRulesRatchet.test.ts` (and the older tests named below). A change that breaks a rule fails CI,
so it cannot reach the website. Change a rule only by changing this file, its test and the code in the same PR.

## Where the answer is made

| Piece | File | Deploys |
|---|---|---|
| Edge in front of every page (forwarding, status, tags, readable text) | `functions/_middleware.ts` | with the website (merge to `main`) |
| What a page is: title, description, canonical, 404, readable text | `supabase/functions/seo-route-metadata/` | `d1-deploy-functions.yml`, staging first, then production |
| The one list of real addresses | `supabase/functions/_shared/appRoutes.ts` (copy of `src/App.tsx` routes) | with seo-route-metadata |
| Sitemap | `functions/sitemap.xml.ts` + `supabase/functions/sitemap` | as above |

## S1 — One address per page
- `http://`, `50mmretina.com` (no www) and `/index.html` forward (301/308) to `https://www.50mmretina.com/...`.
- A page address never ends in `/`: `/neil.basu/` forwards (301) to `/neil.basu`, query kept.
- A post's one address is `/<handle>/post/<id>` (`_shared/postPath.ts`); the canonical tag is that address.
- Google lists forwarded old addresses as "Page with redirect". That is expected, not an error.

## S2 — A page that does not exist says so (404 + noindex)
- No member, post, hashtag, competition, article, course, featured artist, managed page or help answer of that
  name → `status: 404`, `noindex`, source `<kind>-missing`.
- An address no app route can show (not in `APP_ROUTES`) → 404 (`route-missing`).
- A new route in `src/App.tsx` must be added to `appRoutes.ts` in the same PR (test fails otherwise).
- A failed database read is never a 404 (`orThrow`): the page keeps its normal answer.
- The app still loads on a 404 and shows its own "not found".

## S3 — No indexable page is empty for a robot
- Robots that do not run JavaScript read the `<main data-seo-readable>` block the edge puts in `#root`
  (people never see it).
- Detail pages carry their text (description, article, course, prizes and dates); list pages (Competitions,
  Journal, Courses, Premium Members, hashtags, member pages) link their items.
- Every other indexable page gets at least its title, description and the site's main sections (`pageBody`).
- Member text is always escaped (`esc`); no `<script>`, `<iframe>` or `on…=` ever passes (`readableBlock`).

## S4 — The sitemap lists only pages that answer 200
- No forwarded, missing, private, moderated or noindex page in the sitemap
  (`sitemapModeratedOneRule.test.ts`, `canonicalOneAddress.test.ts`).
- Proof after each SEO change: fetch every sitemap address as Googlebot; all must answer 200 with no forward.

## S5 — Proof before "done"
- After deploy, measure live as Googlebot: a missing member, a missing address, a trailing slash, a list page
  and the full sitemap. Record the numbers on the Owner's bug page.
- No daily indexing alarm (Owner 29 Nov 2026: "don't do it").
