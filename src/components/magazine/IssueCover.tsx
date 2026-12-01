import OptimizedImage from "@/components/OptimizedImage";
import type { CSSProperties } from "react";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import type { PublicIssue } from "@/hooks/magazine/useMagazine";
import { cn } from "@/lib/utils";

/** Page width / height of an issue (all pages share the issue's page size; preview default 900 × 1230). */
export function issueRatio(issue: Pick<PublicIssue, "page_w" | "page_h"> | null | undefined): number {
  const w = Number(issue?.page_w);
  const h = Number(issue?.page_h);
  return w > 0 && h > 0 ? w / h : 900 / 1230;
}

export const ratioStyle = (ratio: number): CSSProperties => ({ ["--mz-ratio" as string]: String(ratio) });

/** Year an issue belongs to in the library grid. */
export function issueYear(issue: PublicIssue): string {
  const d = issue.first_published_at ?? issue.published_at;
  const y = d ? new Date(d).getFullYear() : NaN;
  return Number.isFinite(y) ? String(y) : "";
}

/** Library cover: the separate cover if Admin uploaded one, else page 1. */
export function coverKeyFor(issue: PublicIssue, firstPages?: Record<string, { key_m: string; key_s: string }>): string | null {
  return issue.cover_key ?? firstPages?.[issue.id]?.key_m ?? null;
}

/**
 * A cover shown WHOLE with a soft blurred copy filling the space around it (plan §4.1), in the issue's page
 * shape. Used by the library, the latest-issue book and the issue page.
 */
export default function IssueCover({
  objectKey,
  ratio,
  alt,
  className,
  eager,
}: {
  objectKey: string | null;
  ratio: number;
  alt: string;
  className?: string;
  eager?: boolean;
}) {
  const url = mediaUrlFor(objectKey);
  return (
    <div className={cn("mz-cover", className)} style={ratioStyle(ratio)}>
      {url && (
        <>
          <OptimizedImage className="mz-cover-fill" src={url} alt="" loading={eager ? "eager" : "lazy"} />
          <OptimizedImage className="mz-cover-img" src={url} alt={alt} loading={eager ? "eager" : "lazy"} />
        </>
      )}
    </div>
  );
}
