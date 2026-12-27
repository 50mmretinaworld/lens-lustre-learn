/** The one number bubble of the admin: red = late or wrong, blue = waiting. Shows nothing at 0. */
import { cn } from "@/lib/utils";

export default function CountBadge({ n, late, className, label = "waiting" }: { n: number; late?: boolean; className?: string; label?: string }) {
  if (n <= 0) return null;
  return (
    <span
      data-testid="count-badge"
      aria-label={`${n} ${label}`}
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums leading-none",
        late ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground",
        className,
      )}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}
