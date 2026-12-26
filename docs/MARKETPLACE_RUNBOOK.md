# Photo Marketplace — runbook (staging first)

Owner plan of 24 Dec 2026: admin-approved photographers sell licences for their photos at `/marketplace`,
on the website and in both apps. All 8 steps are on **staging only**; nothing goes to `main` or production until the
Owner has seen the full test on the staging site.

## Pages
| Path | Who | What |
|---|---|---|
| `/marketplace` | everyone (switch) | shop: collections, search, filters (shape, main colour), sort, tags |
| `/marketplace/photo/:id` | everyone | watermarked preview, ₹ / $ price, Standard / Extended, coupon, buy |
| `/marketplace/by/:handle` | everyone | one photographer's photos |
| `/marketplace/collections`, `/marketplace/collections/:slug` | everyone | all collections; one collection (its address never changes when it is renamed) |
| `/marketplace/sell` | members (switch) | apply → (approved) upload, my photos, offers, my sales |
| `/marketplace/purchases` | buyers | licences + download (5 per licence, 10-minute link) |
| `/marketplace/report` | everyone / members | licence check; copyright and takedown report (5 a day) |
| `/admin/marketplace` | admins | switch, Sellers, Photos, Orders, Coupons, Collections, Theft & reports, Settings, Activity |

The switch is Admin → Marketplace → "Photo Marketplace: who can see it" (`marketplace`: Off / Selected / All).

## Jobs
- **`market-preview.yml`** makes the watermarked preview and the photo fingerprint (pHash) of each new upload, on
  a GitHub runner, as the converter account. **The database starts it** (SQL 8100, every 5 minutes, only
  when a photo waits or the hourly scan is due) by creating a GitHub deployment; GitHub's own timer is only a fallback
  because it runs hours late. The key (Admin → eCommerce → Marketplace → Settings → "Preview starter") may have the
  Deployments permission **only**. Alarms: `market:preview-wake`, `market:preview-late`. By hand: the "Start now" button.
  The hourly run also does the **theft scan**: all member photos, new and old (posts, stories, entries, gallery), are compared with every photo on
  sale; a near match (≤ 10 bits) becomes a flag in Admin → Marketplace → Theft & reports.
- After the previews it finds the **main colours** of every photo that has none yet, old ones too, from the watermarked preview (SQL 8120).
- The workflow file is on `main` (production) and `staging`; every push to `staging` also runs it there. With nothing queued
  it stops within seconds.

## Money
- Web: Razorpay. `mp-checkout` makes the order (price always read from the database), `mp-confirm` checks the payment
  with Razorpay itself. The fee is Razorpay's real fee + GST for that payment.
- Apps: **no buying** (Owner, 26 Dec 2026). They show the photos; buying is on the website only. The store-billing parts
  (`mp-store-verify`, SQL 8060 / 8061, product ids `mp_inr_…`) stay in the database unused.
- Photographer = (paid − fee) − commission % × shown price. The share is held for the Admin hold days, then goes to the
  Wallet (₹ sales converted at the Admin Wallet rate on that day). Refunds only through Admin → Orders → Refund.

## Before anything can be bought (Owner / outside)
1. **Staging uses a Razorpay LIVE key** (`site_settings.payment_gateways.razorpay`, found 24 Dec 2026). A test purchase on
   staging would take real money. Put a Razorpay **test** key on staging before the buying test; turn on
   international payments for $ prices.
2. Lawyer: Terms of Sale, Seller Agreement, the two licences, the report page text. CA: tax lines (194-O, GST TCS).
3. Android / iPhone test builds only on the Owner's word.

## SQL units (what is applied where: ask the database or the apply-migration runs, not this list)
8000 sellers · 8010 photos · 8020/8021 shop reads · 8030 two currencies · 8040 orders · 8050 coupons ·
8060 in-app store orders · 8061 Google token rule fix · 8070 theft scan + reports · 8080 hardening · 8090 GPS switch · 8100 the database starts the preview job · 8110 file plan (location out anywhere in the file, licence number in the sold file) + theft scan of ALL member photos · 8120 filters (shape, main colour), similar photos, collections.
