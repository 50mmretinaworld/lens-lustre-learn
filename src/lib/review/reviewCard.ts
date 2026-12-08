// "Share your experience" review card — WHEN it shows (Owner 8 Dec 2026). Pure rules, no screen code.
//
//   • First open of the app on this phone is written down; the card waits 2 days from then.
//   • "Write a review" → never again (the store does not tell us whether a review was written).
//   • "Not now" (or closing the card) → once more after 14 days; after the second "Not now", never again.
//   • Phone storage blocked → never (better silent than a card on every start).
// Everyone who is let in by the Admin switch is asked the same way: no "happy members only" (Google's policy).
// The record lives on the phone only, per member: `review-card:<user id>`.

export const FIRST_WAIT_MS = 2 * 24 * 60 * 60 * 1000;
export const AGAIN_WAIT_MS = 14 * 24 * 60 * 60 * 1000;
/** After the update prompt (2.5 s) and the honour sheet (4 s) have had their turn. */
export const SHOW_DELAY_MS = 6000;
export const MAX_NOT_NOW = 2;

export type ReviewCardRecord = {
  /** First time the app was opened by this member on this phone (ms). */
  first: number;
  /** How many times "Not now" was chosen. */
  notNow: number;
  /** When "Not now" was last chosen (ms). */
  lastNotNow?: number;
  /** "Write a review" was tapped. */
  done?: boolean;
};

export const reviewCardKey = (userId: string) => `review-card:${userId}`;

/**
 * The web preview `?review-card=preview` (Owner's screenshots). Remembered for this browser tab, because on a phone
 * the start page sends "/" on to "/feed" and the address loses the "?review-card=preview" on the way.
 */
export const PREVIEW_SESSION_KEY = "review-card-preview";
export function reviewCardPreview(
  search: string = typeof window !== "undefined" ? window.location.search : "",
  session: Pick<Storage, "getItem" | "setItem"> | undefined = typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
): boolean {
  try {
    if (new URLSearchParams(search).get("review-card") === "preview") {
      session?.setItem(PREVIEW_SESSION_KEY, "1");
      return true;
    }
    return session?.getItem(PREVIEW_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

/** A stored record, or null when there is none or it is not ours (never guessed into shape). */
export function parseRecord(raw: string | null): ReviewCardRecord | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ReviewCardRecord>;
    if (typeof v?.first !== "number" || !Number.isFinite(v.first)) return null;
    const notNow = typeof v.notNow === "number" && v.notNow >= 0 ? Math.floor(v.notNow) : 0;
    const rec: ReviewCardRecord = { first: v.first, notNow };
    if (typeof v.lastNotNow === "number" && Number.isFinite(v.lastNotNow)) rec.lastNotNow = v.lastNotNow;
    if (v.done === true) rec.done = true;
    return rec;
  } catch {
    return null;
  }
}

/** Is the card due now? */
export function isDue(rec: ReviewCardRecord, now: number): boolean {
  if (rec.done || rec.notNow >= MAX_NOT_NOW) return false;
  if (rec.notNow === 0) return now - rec.first >= FIRST_WAIT_MS;
  return now - (rec.lastNotNow ?? rec.first) >= AGAIN_WAIT_MS;
}

export const afterWriteReview = (rec: ReviewCardRecord): ReviewCardRecord => ({ ...rec, done: true });

export const afterNotNow = (rec: ReviewCardRecord, now: number): ReviewCardRecord => ({
  ...rec,
  notNow: rec.notNow + 1,
  lastNotNow: now,
});

type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * Read (and on the first open, write) this member's record, then say whether to show the card.
 * Any storage error → false: storage blocked means never.
 */
export function checkDue(store: Store, userId: string, now: number): boolean {
  try {
    const key = reviewCardKey(userId);
    const rec = parseRecord(store.getItem(key));
    if (!rec) {
      store.setItem(key, JSON.stringify({ first: now, notNow: 0 } satisfies ReviewCardRecord));
      return false;
    }
    return isDue(rec, now);
  } catch {
    return false;
  }
}

/** Write the member's choice. A storage error is swallowed: the card already closed. */
export function recordChoice(store: Store, userId: string, choice: "review" | "not-now", now: number): void {
  try {
    const key = reviewCardKey(userId);
    const rec = parseRecord(store.getItem(key)) ?? { first: now, notNow: 0 };
    store.setItem(key, JSON.stringify(choice === "review" ? afterWriteReview(rec) : afterNotNow(rec, now)));
  } catch {
    /* nothing to do */
  }
}
