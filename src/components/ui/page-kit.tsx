/**
 * THE PAGE KIT — the one modern style for the whole site (Owner 30 Nov 2026: "one button style, central policy";
 * "20% done, 80% still OLD" → every page moves onto these pieces, batch by batch).
 *
 *   PageHeader – back link (or back button) + title + one line of help, optional thing on the right.
 *   Panel      – the one container: rounded-xl card with a hairline border. `divided` puts hairlines between rows.
 *   StatTile   – one number with its label (wallet balance, counts, insights).
 *   Chip       – the one on/off chip (interests, filters, He/She). Same corner as every button.
 *
 * Buttons are always the shared <Button> (components/ui/button). A link that looks like a button is
 * <Button asChild><Link …/></Button> — never a <Link> with its own border and padding.
 *
 * The style rules are enforced site-wide by scripts/style-ratchet.mjs (spaced capitals, square corners,
 * hand-drawn buttons, tiny text): its per-file baseline may only go DOWN.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The one container style. */
export const panelCls = "rounded-xl border border-border bg-card";

/** The one on/off chip style. Same corner (rounded-md) as every button. */
export const chipCls = (on: boolean) =>
  cn(
    "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors",
    on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground",
  );

type Back = { label: ReactNode; to: string; onClick?: never } | { label: ReactNode; onClick: () => void; to?: never };

export function PageHeader({
  back,
  title,
  subtitle,
  aside,
  titleProps,
  className,
}: {
  back?: Back;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Shown on the right of the title (save status, one action). */
  aside?: ReactNode;
  /** Extra attributes for the <h1> (for example data-* markers). */
  titleProps?: Record<`data-${string}`, string>;
  className?: string;
}) {
  const backCls = "-ml-2 h-8 px-2 text-muted-foreground";
  return (
    <div className={className}>
      {back &&
        (back.to !== undefined ? (
          <Button asChild variant="ghost" size="sm" className={backCls}>
            <Link to={back.to}>
              <ArrowLeft /> {back.label}
            </Link>
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={back.onClick} className={backCls}>
            <ArrowLeft /> {back.label}
          </Button>
        ))}
      <div className={cn("flex items-start justify-between gap-3", back && "mt-1")}>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold md:text-2xl" {...titleProps}>
            {title}
          </h1>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {aside && <div className="shrink-0 pt-1.5">{aside}</div>}
      </div>
    </div>
  );
}

export function Panel({
  children,
  divided,
  className,
  as: Tag = "div",
  "aria-labelledby": labelledBy,
  "aria-label": label,
}: {
  children: ReactNode;
  /** Hairlines between the direct children (a list of rows). */
  divided?: boolean;
  className?: string;
  as?: "div" | "section";
  /** The panel's name for screen readers (use with as="section"). */
  "aria-labelledby"?: string;
  "aria-label"?: string;
}) {
  return <Tag className={cn(panelCls, divided && "divide-y divide-border", className)} aria-labelledby={labelledBy} aria-label={label}>{children}</Tag>;
}

export function StatTile({
  label,
  value,
  icon: Icon,
  hint,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: LucideIcon;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn(panelCls, "px-4 py-3", className)}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
        <span>{label}</span>
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function Chip({
  on,
  onClick,
  children,
  className,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} disabled={disabled} className={cn(chipCls(on), className)}>
      {children}
    </button>
  );
}
