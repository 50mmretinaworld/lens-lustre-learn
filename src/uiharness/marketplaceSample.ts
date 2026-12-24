/**
 * Photo Marketplace step 1 harness sample (20261224_8000) — what mp_settings / mp_sellers / admin_mp_* answer.
 * Synthetic photographers (no real member). Only answers when __harnessMarketplace is set
 * (scenes screen-admin-marketplace, screen-marketplace-sell). ?seller=pending|approved|rejected shows the
 * member page for that state; no ?seller = a member who has not applied yet.
 */
export function marketplaceSampleOn(): boolean {
  return (globalThis as { __harnessMarketplace?: boolean }).__harnessMarketplace === true;
}

const at = (daysAgo: number, h = 10) => new Date(Date.UTC(2026, 11, 24 - daysAgo, h, 15)).toISOString();

export const sampleMarketSettings = {
  id: true, commission_pct: 10, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40,
  max_photos_per_seller: 50, price_steps: [99, 149, 199, 249, 299, 399, 499, 699, 999, 1499, 1999, 2999, 4999],
  agreement_version: "2026-12-v1", updated_at: at(0, 9), updated_by: null,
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
  return SELLERS.filter((r) => !s || r.status === s);
}

/** mp_sellers as the signed-in member reads it (RLS: own row only), chosen by ?seller=. */
export function sampleMySellerRows(): unknown[] {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("seller") : null;
  if (q === "pending") return [{ ...SELLERS[0] }];
  if (q === "approved") return [{ ...SELLERS[2] }];
  if (q === "rejected") return [{ ...SELLERS[3] }];
  return [];
}

export function sampleMarketAudit() {
  return [
    { id: 6, at: at(0, 8), actor: SELLERS[0].user_id, actor_name: "Ananya Mukherjee", action: "seller_apply", target_user: SELLERS[0].user_id, target_name: "Ananya Mukherjee", detail: {} },
    { id: 5, at: at(1), actor: SELLERS[1].user_id, actor_name: "Rohit Nair", action: "seller_apply", target_user: SELLERS[1].user_id, target_name: "Rohit Nair", detail: {} },
    { id: 4, at: at(4), actor: null, actor_name: "Admin", action: "seller_approve", target_user: SELLERS[2].user_id, target_name: "Meera Iyer", detail: { note: null } },
    { id: 3, at: at(5), actor: null, actor_name: "Admin", action: "seller_reject", target_user: SELLERS[3].user_id, target_name: "Karan Gill", detail: { note: "The name on the bank account is different from the legal name." } },
    { id: 2, at: at(5, 9), actor: null, actor_name: "Admin", action: "settings_update", target_user: null, target_name: null, detail: {} },
  ];
}

/** The switch card's state for `marketplace` (Selected members: the Owner and one tester). */
export function sampleMarketplaceFeatureState() {
  return {
    feature: "marketplace", mode: "selected", note: "Staging test only until the lawyer has checked the agreement", updated_at: at(0, 9), key_configured: null,
    members: [{ user_id: "00000000-0000-4000-8000-0000000000a1", full_name: "Asha Rao", username: "asha.rao", avatar_url: null, added_at: at(0, 9), note: null }],
    history: [{ at: at(0, 9), actor: null, action: "mode", old: null, new: "off", user_id: null, note: "20261224_8000: switch created, Off (no marketplace)" }],
  };
}
