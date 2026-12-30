/**
 * Photo Marketplace step 1 harness sample (20261224_8000) — what mp_settings / mp_sellers / admin_mp_* answer.
 * Synthetic photographers (no real member). Only answers when __harnessMarketplace is set
 * (scenes screen-admin-marketplace, screen-marketplace-sell). ?seller=pending|approved|rejected shows the
 * member page for that state; no ?seller = a member who has not applied yet.
 */
import { PEOPLE_E, withMoneyE } from "./marketplaceSampleE";

export function marketplaceSampleOn(): boolean {
  return (globalThis as { __harnessMarketplace?: boolean }).__harnessMarketplace === true;
}

const at = (daysAgo: number, h = 10) => new Date(Date.UTC(2026, 11, 24 - daysAgo, h, 15)).toISOString();

export const sampleMarketSettings = {
  id: true, commission_pct: 10, commission_pct_usd: 30, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40,
  max_photos_per_seller: 50, price_steps: [99, 149, 199, 249, 299, 399, 499, 699, 999, 1499, 1999, 2999, 4999],
  price_steps_usd: [100, 200, 300, 500, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 20000, 30000, 50000, 60000, 100000],
  agreement_version: "2026-12-v1", remove_gps: true, updated_at: at(0, 9), updated_by: null,
};

const seller = <T extends { status: string } & Record<string, unknown>>(n: number, o: T) => ({
  user_id: `00000000-0000-4000-8000-0000000000b${n}`, avatar_url: null, about_work: null,
  agreement_version: "2026-12-v1", agreement_accepted_at: at(2), kyc_checked: false, applied_at: at(2), reviewed_at: null, admin_note: null, ...o,
});

const SELLERS = [
  seller(1, { full_name: "Ananya Mukherjee", handle: "ananya.frames", status: "pending", legal_name: "Ananya Mukherjee", pan_last4: "482K",
    about_work: "Street and festival photography in Kolkata for 9 years. Durga Puja, Howrah markets, tram lines.", applied_at: at(0, 8), agreement_accepted_at: at(0, 8) }),
  seller(2, { full_name: "Rohit Nair", handle: "rohit.wild", status: "pending", legal_name: "Rohit K Nair", pan_last4: "905M",
    about_work: "Wildlife in the Western Ghats and Kabini. Birds, big cats, monsoon forests.", applied_at: at(1), agreement_accepted_at: at(1) }),
  seller(3, { full_name: "Meera Iyer", handle: "meera.iyer", status: "approved", legal_name: "Meera Iyer", pan_last4: "117P", kyc_checked: true,
    about_work: "Architecture and temple photography across Tamil Nadu.", applied_at: at(5), reviewed_at: at(4) }),
  seller(4, { full_name: "Karan Gill", handle: null, status: "rejected", legal_name: "Karan Gill", pan_last4: "330A", applied_at: at(6), reviewed_at: at(5),
    admin_note: "The name on the bank account is different from the legal name. Please add a bank account in your own name and apply again." }),
];

/** admin_mp_sellers(_status) */
export function sampleAdminSellers(b: Record<string, unknown>) {
  const s = typeof b._status === "string" ? b._status : null;
  return [...SELLERS.map(withMoneyE), ...PEOPLE_E].filter((r) => !s || r.status === s);   // unit E (8260): bank name, money, more people
}

/** mp_sellers as the signed-in member reads it (RLS: own row only), chosen by ?seller=. */
export function sampleMySellerRows(): unknown[] {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("seller") : null;
  if (q === "pending") return [{ ...SELLERS[0] }];
  if (q === "approved") return [{ ...SELLERS[2] }];
  if (q === "rejected") return [{ ...SELLERS[3] }];
  return [];
}

export function sampleMarketHistory() {
  return [
    { id: 6, at: at(0, 8), actor: SELLERS[0].user_id, actor_name: "Ananya Mukherjee", action: "seller_apply", target_user: SELLERS[0].user_id, target_name: "Ananya Mukherjee", detail: {} },
    { id: 5, at: at(1), actor: SELLERS[1].user_id, actor_name: "Rohit Nair", action: "seller_apply", target_user: SELLERS[1].user_id, target_name: "Rohit Nair", detail: {} },
    { id: 4, at: at(4), actor: null, actor_name: "Admin", action: "seller_approve", target_user: SELLERS[2].user_id, target_name: "Meera Iyer", detail: { note: null } },
    { id: 3, at: at(5), actor: null, actor_name: "Admin", action: "seller_reject", target_user: SELLERS[3].user_id, target_name: "Karan Gill", detail: { note: "The name on the bank account is different from the legal name." } },
    { id: 2, at: at(5, 9), actor: null, actor_name: "Admin", action: "settings_update", target_user: null, target_name: null, detail: {} },
  ].map(({ detail, ...r }) => ({
    ...r, actor_handle: null, target_handle: null, photo_id: null, photo_title: null, photo_there: false, preview_key: null, order_id: null, licence_no: null, code: null, thing: null,
    note: (detail as { note?: string | null }).note ?? null,
  }));
}

// ── step 2 · photos (20261224_8010) ─────────────────────────────────────────────────────────────────────────────
const photo = (n: number, o: { status: string } & Record<string, unknown>) => ({
  id: `00000000-0000-4000-8000-0000000000c${n}`, description: "", tags: [], price_std: 499, price_ext: 1999,
  model_release: false, property_release: false, preview_key: `market/preview/00000000-0000-4000-8000-0000000000c${n}.webp`,
  preview_w: 1200, preview_h: 900, width: 6000, height: 4500, fail_code: null, review_note: null, created_at: at(1),
  ready_at: at(1, 11), reviewed_at: null, seller_id: SELLERS[2].user_id, seller_name: "Meera Iyer", seller_handle: "meera.iyer",
  original_bytes: 18_400_000, dup_of: null, ...o,
});

const PHOTOS = [
  photo(1, { status: "live", title: "Brihadeeswarar temple at first light", tags: ["thanjavur", "temple", "architecture"],
    description: "The vimana lit by the first sun, shot from the east courtyard.", price_std: 999, price_ext: 4999, reviewed_at: at(0, 9), created_at: at(3),
    sale: { state: "on_sale", by: null, note: null, limit: 10, sold: 6 } }),
  photo(2, { status: "review", title: "Kapaleeshwarar gopuram, Mylapore", tags: ["chennai", "gopuram"], property_release: true, preview_w: 800, preview_h: 1200 }),
  photo(3, { status: "processing", title: "Meenakshi temple corridor", preview_key: null, preview_w: null, preview_h: null, width: null, height: null, ready_at: null, created_at: at(0, 9) }),
  photo(4, { status: "rejected", title: "Shore temple at dusk", review_note: "The horizon is tilted. Please straighten it and upload again.", reviewed_at: at(0, 8) }),
  photo(5, { status: "failed", title: "Chettinad doorway", fail_code: "too_small", width: 1600, height: 1200, preview_key: null }),
  // Sold out, Hidden, never sold, hidden by our team (SQL 20261230_8380)
  photo(8, { status: "live", title: "Storks on the old nest", reviewed_at: at(0, 9), preview_h: 940, sale: { state: "sold_out", by: null, note: null, limit: 10, sold: 10 } }),
  photo(9, { status: "hidden", title: "Portrait of a sadhu", reviewed_at: at(0, 9), preview_w: 800, preview_h: 1200, sale: { state: "hidden", by: "seller", note: null, limit: null, sold: 2 } }),
  photo(0, { status: "live", title: "Ridges in evening light", reviewed_at: at(0, 9), preview_w: 800, preview_h: 1200, sale: { state: "on_sale", by: null, note: null, limit: null, sold: 0 } }),
  { ...photo(3, { status: "hidden", title: "Boat at noon", reviewed_at: at(0, 9), sale: { state: "hidden", by: "team", note: "The real owner says this photo is a copy.", limit: null, sold: 1 } }), id: "00000000-0000-4000-8000-0000000000ca", preview_key: "market/preview/00000000-0000-4000-8000-0000000000ca.webp" },
];

/** mp_my_photos — the approved sample seller's photos (?seller=approved). */
export function sampleMyPhotos() {
  return new URLSearchParams(location.search).get("seller") === "approved" ? PHOTOS : [];
}

/** mp_my_purchases — one bought photo per place it can be in now: on sale, sold out, hidden, the photographer left (SQL 20261230_8380). */
export function samplePurchases() {
  const row = (n: number, k: string, title: string, shop: string, o: Record<string, unknown> = {}) => ({
    id: `00000000-0000-4000-8000-0000000000b${n}`, photo_id: `00000000-0000-4000-8000-0000000000${k}`, title, licence: "standard", currency: "inr", paid_minor: 49900, status: "paid",
    licence_no: `50MM-2026-00001${n}`, downloads: 1, download_limit: 5, paid_at: at(6 * n), preview_key: `market/preview/00000000-0000-4000-8000-0000000000${k}.webp`, seller_id: SELLERS[2].user_id,
    seller_name: "Meera Iyer", seller_handle: "meera.iyer", can_download: true, licence_words: { name: "Standard", line: "", yes: ["Websites, blogs, social media and apps"] }, asks: {}, shop, ...o });
  return [row(1, "d1", "Brihadeeswarar temple at first light", "on_sale"), row(2, "d5", "Kingfisher on a bamboo stem", "sold_out"), row(3, "c9", "Portrait of a sadhu", "gone"),
    row(4, "d4", "Night lamps", "left", { seller_id: null, seller_name: null, seller_handle: null })];
}

/** mp_my_photo_stats (SQL 20261229_8340) — the sample seller's own numbers. */
export function sampleMyPhotoStats() {
  if (new URLSearchParams(location.search).get("seller") !== "approved") return [];
  return [
    { photo_id: PHOTOS[0].id, views: 412, hearts: 18, sold: 6, earned_inr: 142000, earned_usd: 0, weeks: [20, 40, 35, 70, 90] },
    { photo_id: PHOTOS[1].id, views: 230, hearts: 9, sold: 2, earned_inr: 64000, earned_usd: 0, weeks: [50, 30, 45, 40, 60] },
    { photo_id: PHOTOS[5].id, views: 690, hearts: 31, sold: 10, earned_inr: 449000, earned_usd: 0, weeks: [50, 30, 45, 80, 90] },
    { photo_id: PHOTOS[6].id, views: 230, hearts: 9, sold: 2, earned_inr: 89800, earned_usd: 0, weeks: [50, 30, 45, 40, 20] },
    { photo_id: PHOTOS[7].id, views: 58, hearts: 3, sold: 0, earned_inr: 0, earned_usd: 0, weeks: [0, 10, 25, 40, 60] },
  ];
}

/** mp_my_team_news (SQL 20261229_8340). */
export function sampleTeamNews() {
  if (new URLSearchParams(location.search).get("seller") !== "approved") return [];
  return [
    { at: at(-5, 8), kind: "price_asked", photo_id: PHOTOS[1].id, title: "Kapaleeshwarar gopuram, Mylapore", note: "Buyers pay less for this size.", state: "open", ask_id: "00000000-0000-4000-8000-0000000000a1",
      ask: { asked: [399, 1499, null, null], was: [499, 1999, null, null] } },
    { at: at(-4, 8), kind: "agreement", photo_id: null, title: "2026-12-v2", note: null, state: "accepted", ask_id: null, ask: null },
    { at: at(-3, 8), kind: "turned_down", photo_id: PHOTOS[3].id, title: "Shore temple at dusk", note: "The horizon is tilted. Please straighten it and upload again.", state: null, ask_id: null, ask: null },
  ];
}

/** mp_my_sales — what the money strip reads (held, the next free day, in the Wallet). */
export function sampleMySales() {
  if (new URLSearchParams(location.search).get("seller") !== "approved") return [];
  const sale = (n: number, minor: number, status: string, hold: string) => ({
    id: `00000000-0000-4000-8000-00000000009${n}`, photo_id: PHOTOS[0].id, title: "Brihadeeswarar temple at first light", licence: "standard", currency: "inr", channel: "web",
    shown_minor: minor * 1.2, paid_minor: minor * 1.2, fee_minor: 0, commission_pct: 10, commission_minor: 0, photographer_minor: minor, status,
    licence_no: `50MM-2026-00000${n}`, paid_at: at(10 - n), hold_until: hold, released_at: status === "released" ? at(20) : null, wallet_usd: null, usd_rate: null,
  });
  return [sale(1, 48000, "paid", "2027-01-04T10:00:00Z"), sale(2, 167000, "paid", "2027-01-30T10:00:00Z"), sale(3, 725000, "released", at(20))];
}

const OTHER = [
  photo(6, { status: "review", title: "Howrah bridge in the monsoon", seller_id: SELLERS[0].user_id, seller_name: "Ananya Mukherjee",
    seller_handle: "ananya.frames", tags: ["kolkata", "monsoon"], price_std: 299, price_ext: 1499, original_bytes: 9_800_000, width: 5472, height: 3648, preview_h: 800 }),
  photo(7, { status: "review", title: "Temple at first light", seller_id: SELLERS[1].user_id, seller_name: "Rohit Nair", seller_handle: "rohit.wild",
    dup_of: "00000000-0000-4000-8000-0000000000c1", created_at: at(0, 7), ready_at: at(0, 7) }),
];

/** admin_mp_photos(_status) */
export function sampleAdminPhotos(b: Record<string, unknown>) {
  const s = typeof b._status === "string" ? b._status : null;
  return [...OTHER, ...PHOTOS].filter((r) => !s || r.status === s);
}

// ── step 3 · shop (20261224_8020) ───────────────────────────────────────────────────────────────────────────────
// ₹ in whole rupees, $ in cents (SQL 8030); a photo may be sold in one currency only.
// No count of hearts or sales: the shop never gets them (SQL 20261228_8190). `category` and Editor's `choice`: SQL 8170.
const shopRow = (n: number, title: string, who: 0 | 1 | 2, tags: string[], std: number | null, ext: number | null, w = 1200, h = 800,
                 stdUsd: number | null = null, extUsd: number | null = null) => ({
  id: `00000000-0000-4000-8000-0000000000d${n}`, seller_id: SELLERS[who].user_id,
  seller_name: ["Ananya Mukherjee", "Rohit Nair", "Meera Iyer"][who], seller_handle: ["ananya.frames", "rohit.wild", "meera.iyer"][who],
  seller_avatar: null, title, tags, price_std: std, price_ext: ext, price_std_usd: stdUsd, price_ext_usd: extUsd,
  preview_key: `market/preview/00000000-0000-4000-8000-0000000000d${n}.webp`, preview_w: w, preview_h: h, listed_at: at(n), card: { sold_out: n === 5 },
  category: CATEGORY_OF[n], choice: [1, 2, 3, 5, 7].includes(n), loved: false,
});
const CATEGORY_OF: Record<number, string> = { 1: "architecture", 2: "street", 3: "wildlife", 4: "street", 5: "bird", 6: "cultural", 7: "landscape" };
const SHOP = [
  shopRow(1, "Brihadeeswarar temple at first light", 2, ["thanjavur", "temple", "architecture"], 999, 4999, 1200, 800, 2000, 7500),
  shopRow(2, "Howrah bridge in the monsoon rain, from the Mallick Ghat flower market", 0, ["kolkata", "monsoon", "bridge"], 299, 1499),
  shopRow(3, "Tiger crossing the track, Tadoba", 1, ["wildlife", "tiger"], null, null, 1200, 900, 5000, 60000),
  shopRow(4, "Chai stall, Darjeeling morning", 0, ["darjeeling", "street"], 199, 999, 800, 1200),
  shopRow(5, "Kingfisher on a bamboo stem", 1, ["wildlife", "birds"], 499, 2999, 900, 1200),
  shopRow(6, "Kumartuli idol makers", 0, ["kolkata", "street", "festival"], 399, 1999, 1800, 820),
  shopRow(7, "Backwaters at dusk, Alleppey", 2, ["kerala", "landscape"], 699, 2999),
];

/** Main colours of the shop samples (SQL 8120), by number; the shape comes from the size. */
const COLOURS_OF: Record<string, string[]> = { "1": ["orange", "blue"], "2": ["blue"], "3": ["orange", "green"], "4": ["brown", "orange"], "5": ["blue", "green"], "6": ["orange", "brown"], "7": ["orange", "blue"] };
const coloursOf = (r: { id: string }) => COLOURS_OF[r.id.slice(-1)] ?? [];
const shapeOf = (r: { preview_w: number; preview_h: number }) =>
  r.preview_w >= 2 * r.preview_h ? "panorama" : r.preview_w > 1.1 * r.preview_h ? "landscape" : r.preview_h > 1.1 * r.preview_w ? "portrait" : "square";

const COLLECTIONS = [
  { n: 1, slug: "monsoon-days", name: "Monsoon Days", blurb: "Rain, rivers and the light after it", shown: true, photos: [2, 7, 5] },
  { n: 2, slug: "old-kolkata", name: "Old Kolkata", blurb: "Bridges, idol makers and tea stalls", shown: true, photos: [6, 2, 4] },
  { n: 3, slug: "wild-india", name: "Wild India", blurb: "Big cats and birds", shown: true, photos: [3, 5] },
  { n: 4, slug: "temple-light", name: "Temple Light", blurb: null, shown: true, photos: [1, 7, 6] },
  { n: 5, slug: "festival-colours", name: "Festival Colours", blurb: "Holi, Durga Puja, Diwali", shown: false, photos: [6] },
];
const inShop = (n: number) => SHOP.find((r) => r.id.endsWith(`d${n}`))!;

/** mp_shop_collections */
export function sampleShopCollections(b: Record<string, unknown>) {
  return COLLECTIONS.filter((c) => c.shown && (!b._slug || c.slug === b._slug)).slice(0, Number(b._limit ?? 60))
    .map((c) => ({ slug: c.slug, name: c.name, blurb: c.blurb, photos: c.photos.length, covers: c.photos.slice(0, 3).map((n) => inShop(n).preview_key) }));
}

/** mp_shop_similar */
export function sampleShopSimilar(b: Record<string, unknown>) {
  const me = SHOP.find((r) => r.id === b._id);
  if (!me) return [];
  const score = (r: (typeof SHOP)[number]) => 3 * r.tags.filter((t) => me.tags.includes(t)).length + 2 * coloursOf(r).filter((c) => coloursOf(me).includes(c)).length;
  const rows = SHOP.filter((r) => r.seller_id !== me.seller_id && score(r) > 0).sort((a, c) => score(c) - score(a));
  return rows.map((r) => ({ ...r, total: rows.length }));
}

/** admin_mp_collections · admin_mp_collection_pick */
const pick = (r: (typeof SHOP)[number]) => ({ id: r.id, title: r.title, preview_key: r.preview_key });
export function sampleAdminCollections() {
  return COLLECTIONS.map((c) => ({ id: `00000000-0000-4000-8000-0000000000c${c.n}`, slug: c.slug, name: c.name, blurb: c.blurb, shown: c.shown,
    updated_at: at(c.n), photos: c.photos.map((n) => ({ ...pick(inShop(n)), on_sale: true })) }));
}
export function sampleCollectionPick(b: Record<string, unknown>) {
  const rows = sampleShopPhotos({ _q: b._q, _limit: b._limit, _offset: b._offset });
  return rows.map((r) => ({ ...pick(r), seller_name: r.seller_name, total: r.total }));
}

/** mp_shop_photos */
export function sampleShopPhotos(b: Record<string, unknown>) {
  const q = typeof b._q === "string" ? b._q.toLowerCase() : "";
  const tag = typeof b._tag === "string" ? b._tag : null;
  const coll = b._collection ? COLLECTIONS.find((c) => c.shown && c.slug === b._collection) : null;
  if (b._collection && !coll) return [];
  let rows = (coll ? coll.photos.map(inShop) : SHOP).filter((r) => (!b._shape || shapeOf(r) === b._shape) && (!b._colour || coloursOf(r).includes(String(b._colour)))
    && (!b._seller || r.seller_id === b._seller) && (!tag || r.tags.includes(tag)) && (!b._choice || r.choice) && (!b._category || r.category === b._category)
    && (!q || `${r.title} ${r.tags.join(" ")} ${r.seller_name}`.toLowerCase().includes(q)));
  const worth = (r: (typeof SHOP)[number]) => r.price_std ?? ((r.price_std_usd ?? 0) * 85) / 100;
  if (b._sort === "price_low") rows = [...rows].sort((a, c) => worth(a) - worth(c));
  if (b._sort === "price_high") rows = [...rows].sort((a, c) => worth(c) - worth(a));
  const off = Number(b._offset ?? 0);
  return rows.slice(off, off + Number(b._limit ?? 24)).map((r) => ({ ...r, total: rows.length }));
}

/** mp_shop_photo */
export function sampleShopPhoto(b: Record<string, unknown>) {
  const r = SHOP.find((x) => x.id === b._id);
  return r ? [{ ...r, description: "Shot at 6:10 am from the east courtyard, as the first sun lit the vimana. No people in frame.",
    width: 6000, height: 4000, file_type: "JPEG", file_bytes: 18_400_000, model_release: false, property_release: true }] : [];
}

/** mp_shop_seller */
export function sampleShopSeller(b: Record<string, unknown>) {
  const r = SHOP.find((x) => x.seller_handle === b._handle || x.seller_id === b._handle);
  return r ? [{ seller_id: r.seller_id, seller_name: r.seller_name, seller_handle: r.seller_handle, seller_avatar: null,
    bio: "Temples, rivers and the people around them.", place: "Chennai", selling_since: at(30),
    photo_count: SHOP.filter((x) => x.seller_id === r.seller_id).length }] : [];
}

/** mp_shop_tags */
export function sampleShopTags() {
  const m = new Map<string, number>();
  for (const r of SHOP) for (const t of r.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).map(([tag, photos]) => ({ tag, photos }));
}

// ── the page an admin edits, the front page's parts, Admin → Marketplace (SQL 20261228_8160, 8170, 8180) ─────────────
/** The published page: only what an admin saved; the standard page (lib/marketplace/page.ts) fills the rest. */
const PAGE = {
  hero: { photo: SHOP[6].preview_key, change: "same", credit: true },
  search: { topics: ["temple", "monsoon", "tiger", "street food"] },
  notice: { on: true, text: "New: Wild India, a collection of big cats and birds.", link: "See it", to_page: "/marketplace/collections/wild-india", from: "", to: "" },
};
const DRAFT = { ...PAGE, hero: { ...PAGE.hero, line: "Licences for photos by real Indian photographers. Our team checks every photo." } };
/** ?draft=drawn: the three changes of the drawing s-shop-page (title, an empty Buy button, the button colour) and a wrong notice. */
const harnessParam = (k: string) => (typeof location === "undefined" ? null : new URLSearchParams(location.search).get(k));
const drawnDraft = () => (harnessParam("draft") !== "drawn" ? null : {
  ...PAGE, hero: { ...PAGE.hero, title: "Photos you can license" }, look: { accent: "#0b7a4b" }, words: { buy: "" },
  notice: { ...PAGE.notice, from: "2027-01-10", to: "2027-01-05", to_page: "https://othersite.com" },
  seo: { title: "Photo Marketplace: licences for photos by real photographers in India" },
});
const MAILS = {
  mails: harnessParam("draft") === "drawn" ? { buyer: { subject: "Your photo licence from 50mm Retina World", body: "Thank you, {name}. Your photo {photo} is ready. Your licence number is {licence}." } } : {},
  subject: "Your photo licence from 50mm Retina World", thanks: "Thank you. Your photo is ready to download.",
  sample: { name: "Mira", photo: SHOP[0].title, preview: SHOP[0].preview_key as string | null, licence: "50MM-2026-000123" },
};

/** The answers of the reads (each only while the sample is on) and of the writes, as the SQL gives them. Spread into RPCS. */
const on = <T>(f: (b: Record<string, unknown>) => T, off: unknown) => (b: Record<string, unknown>) => (marketplaceSampleOn() ? f(b) : off);
const bySeller = () => [...new Set(SHOP.map((r) => r.seller_id))].map((sid) => SHOP.filter((r) => r.seller_id === sid));
const FIGURES: Record<string, { score: number | null; reported_sold: number | null }> = {
  [SHOP[0].id]: { score: 82, reported_sold: 9 }, [SHOP[2].id]: { score: 64, reported_sold: null },
};
const dayOf = (daysAgo: number) => at(daysAgo).slice(0, 10);

export const MARKET_PAGE_RPCS: Record<string, (b: Record<string, unknown>) => unknown> = {
  mp_shop_page: on(() => ({ open: true, version: 3, page: PAGE, may: { buy: true, sell: true, hearts: true, picture: true } }), { open: false, version: null, page: {} }),
  mp_shop_cats: on(() => [...new Set(SHOP.map((r) => r.category))].map((category) => {
    const rows = SHOP.filter((r) => r.category === category);
    return { category, photos: rows.length, preview_key: (rows.find((r) => r.choice) ?? rows[0]).preview_key };
  }), []),
  mp_shop_people: on((b) => bySeller().slice(0, Number(b._limit ?? 5)).map((rows) => ({
    seller_id: rows[0].seller_id, seller_name: rows[0].seller_name, seller_handle: rows[0].seller_handle, seller_avatar: null,
    bio: "Temples, rivers and the people around them.", cover: rows[0].preview_key, best: rows[0].preview_key, photos: rows.length,
  })), []),
  mp_shop_top_words: on((b) => ["temple", "monsoon", "tiger", "kolkata"].slice(0, Number(b._limit ?? 6)), []),
  mp_shop_figures: on((b) => ((b._ids as string[] | undefined) ?? []).filter((x) => FIGURES[x]).map((x) => ({ photo_id: x, ...FIGURES[x] })), []),
  mp_search_note: () => null,
  // 8320: one rate, the spelling help, the admin about text of a shop
  mp_shop_rate: () => 85,
  mp_shop_fix: (b) => ({ fix: String(b._q ?? "").toLowerCase().includes("kolkatta") ? "kolkata" : null, close: [] }),
  admin_mp_seller_about: (b) => b._about ?? null,
  mp_photo_love: (b) => ({ loved: b._on === true }),
  // Admin → Marketplace (lib/marketplace/adminPage.ts): one change waits in the draft
  admin_mp_page: on(() => ({ live: PAGE, draft: drawnDraft() ?? DRAFT, rev: 12, version: 3, published_at: at(1), plan_at: harnessParam("plan") ? at(-2, 18) : null, plan_by: null,
    versions: [{ id: 3, at: at(1), note: null, by: "Admin", same: true, changed: ["hero.title", "look.accent", "sections#2"] },
      { id: 2, at: at(3), note: "Monsoon notice", by: "Admin", same: false, changed: ["notice.on=false"] }, { id: 1, at: at(5), note: null, by: "Admin", same: false, changed: null }] }),
    { live: {}, draft: null, rev: 1, version: 1, published_at: null, versions: [] }),
  admin_mp_page_save: (b) => Number(b._rev ?? 12) + 1,
  admin_mp_page_publish: (b) => ({ rev: Number(b._rev ?? 12) + 1, version: 4 }),
  admin_mp_page_version: () => PAGE,
  // SQL 20261229_8290: Publish later, e-mail words
  admin_mp_page_plan: (b) => ({ plan_at: b._at ?? null }),
  admin_mp_mails: () => MAILS,
  admin_mp_mails_save: (b) => ({ ...MAILS, mails: b._mails }),
  admin_mp_mail_test: () => null,
  // always 14 days, like the SQL (generate_series)
  admin_mp_dashboard: () => {
    const live = marketplaceSampleOn(), n = [0, 1, 0, 2, 1, 0, 0, 3, 1, 0, 2, 0, 1, 1], inr = [0, 999, 0, 1598, 299, 0, 0, 2397, 499, 0, 1398, 0, 699, 199];
    return {
      photos: live ? 2 : 0, photos_oldest: live ? at(1) : null, sellers: live ? 2 : 0, copies: live ? 1 : 0, reports: 0,
      days: Array.from({ length: 14 }, (_, i) => ({ day: dayOf(13 - i), n: live ? n[i] : 0, inr: live ? inr[i] * 100 : 0, usd: live && i === 7 ? 5000 : 0 })),
      tiles: live ? { today: 4, today_inr: 219600, today_usd: 0, held_inr: 1842000, held_usd: 0, next: at(-6), refunds: 1, failed: 2, late: 1 }
        : { today: 0, today_inr: 0, today_usd: 0, held_inr: 0, held_usd: 0, next: null, refunds: 0, failed: 0, late: 0 },
      best: live ? [{ id: SHOP[0].id, title: SHOP[0].title, preview_key: SHOP[0].preview_key, sold: 4 }, { id: SHOP[1].id, title: SHOP[1].title, preview_key: SHOP[1].preview_key, sold: 2 }] : [],
    };
  },
  admin_mp_searches: on(() => [{ word: "temple", times: 41, hits: 41 }, { word: "monsoon", times: 23, hits: 23 }, { word: "camel", times: 7, hits: 0 }], []),
  // unit I (SQL 20261229_8300)
  admin_mp_search_report: on((b) => ({ since: dayOf(80),
    top: [{ word: "temple", times: 41, before: b._days == null ? null : 32, sales: 3 }, { word: "monsoon", times: 23, before: b._days == null ? null : 25, sales: 1 }],
    nothing: [{ word: "camel", times: 7 }] }), { since: null, top: [], nothing: [] }),
  admin_mp_category_counts: on(() => ({ street: 1, travel: 1 }), {}),
  admin_mp_collection_stats: () => ({}),
  admin_mp_photo_ids: on(() => SHOP.map((p) => p.id), []),
  mp_search_sold: () => 0,
  admin_mp_photo_edit: () => null,
  admin_mp_photos_bulk: (b) => ({ done: ((b._ids as unknown[] | undefined) ?? []).length, failed: [], before: [] }),
  admin_mp_price_ask: () => "00000000-0000-4000-8000-0000000000e1",
  admin_mp_figures: on((b) => ({ ...(FIGURES[String(b._photo)] ?? { score: null, reported_sold: null }), log: [] }), { score: null, reported_sold: null, log: [] }),
  admin_mp_figures_set: () => null,
  admin_mp_past_sales: on(() => [{ id: "00000000-0000-4000-8000-0000000000e2", photo_id: SHOP[0].id, title: SHOP[0].title, preview_key: SHOP[0].preview_key,
    buyer: "Chennai Heritage Trust", sold_on: dayOf(20), currency: "inr", amount_minor: 1_500_000, bill_no: "CHT-2026-14", removed: false }], []),
  admin_mp_past_sale_add: () => "00000000-0000-4000-8000-0000000000e3",
  admin_mp_past_sale_remove: () => null,
  admin_mp_order_mail: () => true,
  admin_mp_seller_set: () => null,
  admin_mp_collections_order: () => null,
};

/** The switch card's state for `marketplace` (Selected members: the Owner and one tester). */
export function sampleMarketplaceFeatureState() {
  return {
    feature: "marketplace", mode: "selected", note: "Staging test only until the lawyer has checked the agreement", updated_at: at(0, 9), key_configured: null,
    members: [{ user_id: "00000000-0000-4000-8000-0000000000a1", full_name: "Asha Rao", username: "asha.rao", avatar_url: null, added_at: at(0, 9), note: null }],
    history: [{ at: at(0, 9), actor: null, action: "mode", old: null, new: "off", user_id: null, note: "20261224_8000: switch created, Off (no marketplace)" }],
  };
}
