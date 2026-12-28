/** Admin-typed trust numbers (Readers / Rating 0–5 / Rating Count), as Courses and the Magazine show them. */
export interface TrustNumbers { readers: number; rating: number; ratingCount: number }

/** Keep each number inside what the database accepts: whole numbers ≥ 0, rating 0–5 with one decimal. */
export function clampTrust(t: TrustNumbers): TrustNumbers {
  const whole = (v: number) => Math.max(0, Math.trunc(Number.isFinite(v) ? v : 0));
  const rating = Math.min(5, Math.max(0, Number.isFinite(t.rating) ? Math.round(t.rating * 10) / 10 : 0));
  return { readers: whole(t.readers), rating, ratingCount: whole(t.ratingCount) };
}
