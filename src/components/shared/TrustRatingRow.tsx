import type { ReactNode } from "react";
import { Star, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";

/**
 * THE ONE RATING ROW — "4.8 ★★★★☆ (2,678)  👥 63,450" (Owner, final: Admin-set like Courses).
 *
 * Courses (CoursePage) and the Magazine (library, issue page) draw it from here, so it can never look different
 * in two places. The numbers are the ones Admin types (Readers / Rating 0–5 / Rating Count, lib/trustNumbers);
 * nothing is counted or voted. Never put these numbers into JSON-LD (no aggregateRating).
 *
 * `onDark` = white text on a dark hero (Courses); the default follows the page's own colours.
 */
export interface TrustRatingRowProps {
  rating: number;
  ratingCount: number;
  readers: number;
  /** Words after the readers number (Courses: "students enrolled"); none on the Magazine. */
  readersLabel?: ReactNode;
  onDark?: boolean;
  className?: string;
  /** Font for the readers number (Courses passes its heading font). */
  readersStyle?: React.CSSProperties;
}

export default function TrustRatingRow({ rating, ratingCount, readers, readersLabel, onDark, className, readersStyle }: TrustRatingRowProps) {
  // Not in the iPhone app (App Store 2.3.1): these numbers are typed by Admin, and Apple asks where a rating comes from.
  if (isNativeIOSApp()) return null;
  const ratingWhole = Math.floor(rating);
  const ratingDisplay = rating > 0 ? rating.toFixed(1) : "0.0";
  const quiet = onDark ? "text-white/50" : "text-muted-foreground";
  return (
    <div
      className={cn("flex items-center gap-4 flex-wrap", className)}
      role="group"
      aria-label={`Rating ${ratingDisplay} out of 5${ratingCount > 0 ? ` from ${ratingCount.toLocaleString()} ratings` : ""}, ${readers.toLocaleString()} readers`}
    >
      <div className="flex items-center gap-1">
        <span className="text-sm font-medium text-yellow-500">{ratingDisplay}</span>
        <div className="flex" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <Star
              key={i}
              className={`h-3.5 w-3.5 ${i <= ratingWhole ? "text-yellow-500 fill-yellow-500" : "text-yellow-500/40 fill-yellow-500/20"}`}
            />
          ))}
        </div>
        {ratingCount > 0 && <span className={cn("text-xs ml-1", quiet)}>({ratingCount.toLocaleString()})</span>}
      </div>
      <span className={cn("flex items-center gap-1 text-xs", quiet)} style={readersStyle}>
        <Users className="h-3 w-3" aria-hidden="true" /> {readers.toLocaleString()}
        {readersLabel ? <> {readersLabel}</> : null}
      </span>
    </div>
  );
}
