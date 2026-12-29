/**
 * Harness sample for Admin → Photographers (unit E, 29 Dec 2026, SQL 20261229_8260): the Wallet bank name, money per
 * photographer, and more made-up people so the one search over every tab, the twins warning and Compare can be seen.
 * Synthetic people only.
 */
const at = (daysAgo: number) => new Date(Date.UTC(2026, 11, 24 - daysAgo, 10, 15)).toISOString();
const base = (n: number) => ({
  user_id: `00000000-0000-4000-8000-0000000000e${n}`, avatar_url: null, about_work: null, agreement_version: "2026-12-v1",
  agreement_accepted_at: at(20), kyc_checked: true, applied_at: at(20), reviewed_at: at(19), admin_note: null,
  star: false, cover: null, own_commission: null, own_limit: null, photos_live: 0, sold: 0,
  bank_name: null as string | null, earned_inr: 0, earned_usd: 0, held_inr: 0, held_usd: 0,
});

export const PEOPLE_E = [
  { ...base(1), full_name: "Asha Rao", handle: "asha.rao", status: "approved", legal_name: "Asha Rao", pan_last4: "731K", about_work: "Birds and rivers of Bengal.",
    photos_live: 12, sold: 31, star: true, own_commission: 8, earned_inr: 940000, held_inr: 215000, bank_name: "ASHA RAO", applied_at: at(60), reviewed_at: at(58) },
  { ...base(2), full_name: "Rohan Rossi", handle: "rohan.rossi23", status: "approved", legal_name: "Rohan Rossi", pan_last4: "204P", about_work: "Street portraits",
    photos_live: 4, sold: 2, earned_inr: 52000, earned_usd: 1250, held_inr: 0, agreement_version: "2026-11-v0", bank_name: "ROHAN ROSSI", applied_at: at(40), reviewed_at: at(39) },
  { ...base(3), full_name: "Rohan Rossi", handle: "rohan.rossi22", status: "approved", legal_name: "Rohan Rossi", pan_last4: "558C", about_work: "Markets and food",
    photos_live: 1, bank_name: "ROHAN ROSSI", applied_at: at(30), reviewed_at: at(29) },
  { ...base(4), full_name: "Mira Paul", handle: "mira.paul", status: "pending", kyc_checked: false, legal_name: "Mira Paul", pan_last4: "482C", about_work: "Tea gardens of Darjeeling",
    bank_name: "M K TRADERS", applied_at: at(3), reviewed_at: null },
  { ...base(5), full_name: "Kiran Ashgrove", handle: "kiran.ash", status: "suspended", legal_name: "Kiran Ashgrove", pan_last4: "492F", about_work: "Architecture",
    sold: 4, admin_note: "Two photos belong to someone else.", applied_at: at(88), reviewed_at: at(9) },
];

/** The 8260 columns for a row of the older sample that does not have them. */
export const withMoneyE = <T extends Record<string, unknown>>(r: T) => ({
  bank_name: r.status === "pending" ? String(r.legal_name ?? "").toUpperCase() : null, earned_inr: 0, earned_usd: 0, held_inr: 0, held_usd: 0, star: false, cover: null,
  own_commission: null, own_limit: null, photos_live: 0, sold: 0, ...r,
});
