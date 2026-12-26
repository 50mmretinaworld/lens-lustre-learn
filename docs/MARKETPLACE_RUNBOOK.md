# Photo Marketplace — runbook (staging first)

Owner plan of 24 Dec 2026: admin-approved photographers sell licences for their photos at `/marketplace`,
on the website and in both apps. All 8 steps are on **staging only**; nothing goes to `main` or production until the
Owner has seen the full test on the staging site.

## Pages
| Path | Who | What |
|---|---|---|
| `/marketplace` | everyone (switch) | shop: search, sort, tags |
| `/marketplace/photo/:id` | everyone | watermarked preview, ₹ / $ price, Standard / Extended, coupon, buy |
| `/marketplace/by/:handle` | everyone | one photographer's photos |
| `/marketplace/sell` | members (switch) | apply → (approved) upload, my photos, offers, my sales |
| `/marketplace/purchases` | buyers | licences + download (5 per licence, 10-minute link) |
| `/marketplace/report` | everyone / members | licence check; copyright and takedown report (5 a day) |
| `/admin/marketplace` | admins | switch, Sellers, Photos, Orders, Coupons, Theft & reports, Settings, Activity |

The switch is Admin → Marketplace → "Photo Marketplace: who can see it" (`marketplace`: Off / Selected / All).

## Jobs
- **`market-preview.yml`** makes the watermarked preview and the photo fingerprint (pHash) of each new upload, on
  the Oracle-free GitHub runner, as the converter account. **The database starts it** (SQL 8100, every 5 minutes, only
  when a photo waits or the hourly scan is due) by creating a GitHub deployment; GitHub's own timer is only a fallback
  because it runs hours late. The key (Admin → eCommerce → Marketplace → Settings → "Preview starter") may have the
  Deployments permission **only**. Alarms: `market:preview-wake`, `market:preview-late`. By hand: the "Start now" button.
  The hourly run also does the **theft scan**: new member photos (posts, stories, entries, gallery) are compared with every photo on
  sale; a near match (≤ 10 bits) becomes a flag in Admin → Marketplace → Theft & reports.
- Schedules and manual runs only work for a workflow file that is on `main`. While the marketplace is staging-only,
  the job therefore runs on **every push to `staging`**. With nothing queued it stops within seconds.

## Money
- Web: Razorpay. `mp-checkout` makes the order (price always read from the database), `mp-confirm` checks the payment
  with Razorpay itself. The fee is Razorpay's real fee + GST for that payment.
- Android: Google Play Billing; iPhone: Apple In-App Purchase. `mp-store-verify` asks Google / Apple itself; each
  purchase token is used once. Store products = one per Admin price step (`mp_inr_199`, `mp_usd_500`, …; list in
  Admin → Marketplace → Settings).
- Photographer = (paid − fee) − commission % × shown price. The share is held for the Admin hold days, then goes to the
  Wallet (₹ sales converted at the Admin Wallet rate on that day). Refunds only through Admin → Orders → Refund.

## Before anything can be bought (Owner / outside)
1. **Staging uses a Razorpay LIVE key** (`site_settings.payment_gateways.razorpay`, found 24 Dec 2026). A test purchase on
   staging would take real money. Put a Razorpay **test** key on staging before the buying test; turn on
   international payments for $ prices.
2. Play Console: create the price-step products; set the `GOOGLE_PLAY_SERVICE_ACCOUNT` function secret.
3. App Store Connect: create the In-App Purchase products; set `APPLE_IAP_KEY_ID`, `APPLE_IAP_ISSUER_ID`,
   `APPLE_IAP_PRIVATE_KEY` (and `IOS_BUNDLE_ID`).
4. Lawyer: Terms of Sale, Seller Agreement, the two licences, the report page text. CA: tax lines (194-O, GST TCS).
5. Android / iPhone test builds only on the Owner's word.

## SQL units (all staging: applied + PROBE PASS)
8000 sellers · 8010 photos · 8020/8021 shop reads · 8030 two currencies · 8040 orders · 8050 coupons ·
8060 in-app store orders · 8061 Google token rule fix · 8070 theft scan + reports · 8080 hardening · 8090 GPS switch · 8100 the database starts the preview job.
