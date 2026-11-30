/**
 * THE compact profile/settings layout (Owner 30 Nov 2026: "less space, compact look, like a pro front view";
 * second round: "Facebook sections" — each section shows its details as plain text with a small Edit link).
 * One shared set of pieces, so the look is changed here once and every page follows:
 *
 *   SettingsCard       – the one container: a rounded card whose children are divided by hairlines.
 *   PanelSection       – a section inside a card: bold title, optional action on the right, content below.
 *   EditableSection    – a PanelSection that shows plain text, and swaps to its form when "Edit" / "Add" is pressed.
 *   InfoLine           – one line of a section's text view: icon, value (or a muted "Add …"), optional note.
 *   SettingsToggleRow  – a title, one line of help, and an on/off switch (a real checkbox; role stays "checkbox").
 *   SettingsLinkRow    – a row that opens another settings screen, with a chevron.
 *   SettingsField      – a label + one input inside a form.
 *
 * BUTTONS: every button on these pages is the shared <Button> (components/ui/button) — one corner size
 * (rounded-md), one height scale. Toggle chips use `chipCls` (same corner). Owner 30 Nov: "one button style".
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const fieldInputCls =
  "w-full h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:opacity-60 disabled:cursor-not-allowed";

/** The one on/off chip (interests, language, He/She). Same corner as every button. */
export const chipCls = (on: boolean) =>
  cn(
    "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors",
    on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground",
  );

export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-xl border border-border bg-card divide-y divide-border", className)}>{children}</div>;
}

export function PanelSection({
  id,
  title,
  action,
  children,
  className,
}: {
  id?: string;
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn("scroll-mt-20 px-4 py-3", className)}>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/** "Edit" / "Add" / "Done" — the one section action, the shared Button. */
export function SectionAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick} className="h-8 px-2 text-primary hover:text-primary">
      {children}
    </Button>
  );
}

export function EditableSection({
  id,
  title,
  isEmpty,
  editing,
  onEditingChange,
  view,
  children,
}: {
  id?: string;
  title: ReactNode;
  /** Empty sections say "Add" instead of "Edit". */
  isEmpty?: boolean;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** The plain-text view. */
  view: ReactNode;
  /** The form. */
  children: ReactNode;
}) {
  return (
    <PanelSection
      id={id}
      title={title}
      action={
        <SectionAction onClick={() => onEditingChange(!editing)}>{editing ? "Done" : isEmpty ? "Add" : "Edit"}</SectionAction>
      }
    >
      {editing ? <div className="grid gap-3 pb-1 pt-1">{children}</div> : view}
    </PanelSection>
  );
}

export function InfoLine({
  icon: Icon,
  children,
  empty,
  note,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  /** Muted "Add …" text instead of a value. */
  empty?: boolean;
  /** Small muted text after the value (e.g. who can see it). */
  note?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 py-1 text-sm">
      {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
      <span className={cn("min-w-0 truncate", empty ? "text-muted-foreground" : "text-foreground")}>{children}</span>
      {note ? <span className="shrink-0 text-xs text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/**
 * Google-style group (Owner 30 Nov 2026 chose "Google hub", like myaccount.google.com): a card with a title and
 * one line of description, then InfoRows divided by hairlines.
 */
export function InfoGroup({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="px-4 pb-2 pt-4 md:px-5">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

/** One tappable row: label, value (or muted placeholder), optional extra (privacy icon), chevron. */
export function InfoRow({
  label,
  value,
  placeholder,
  extra,
  onClick,
}: {
  label: ReactNode;
  value?: ReactNode;
  placeholder?: ReactNode;
  extra?: ReactNode;
  onClick: () => void;
}) {
  const empty = value === undefined || value === null || value === "" || value === false;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none md:px-5"
    >
      <span className="min-w-0 flex-1 md:grid md:grid-cols-[9rem_1fr] md:items-center md:gap-4">
        <span className="block text-xs font-medium text-muted-foreground md:text-sm md:font-normal">{label}</span>
        <span className={cn("block min-w-0 truncate text-sm", empty ? "text-muted-foreground" : "text-foreground")}>
          {empty ? placeholder : value}
        </span>
      </span>
      {extra ? <span className="shrink-0 text-muted-foreground">{extra}</span> : null}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}

export function SettingsField({
  label,
  htmlFor,
  extra,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        {extra ? <div className="flex shrink-0 items-center gap-2">{extra}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** Settings group: a card with its title inside, rows below. */
export function SettingsSection({
  icon: Icon,
  title,
  children,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card">
      <h2 className="flex items-center gap-2 px-4 pb-1 pt-3 text-[15px] font-semibold text-foreground">
        {Icon ? <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
        {title}
      </h2>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

export function SettingsToggleRow({
  icon: Icon,
  title,
  hint,
  checked,
  onChange,
  testId,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-muted/30">
      {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-foreground">{title}</span>
        {hint ? <span className="block text-xs leading-snug text-muted-foreground">{hint}</span> : null}
      </span>
      <span className="relative inline-flex shrink-0">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          data-testid={testId}
        />
        <span
          aria-hidden="true"
          className="h-5 w-9 rounded-full bg-input transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-background shadow transition-transform peer-checked:translate-x-4"
        />
      </span>
    </label>
  );
}

export function SettingsLinkRow({
  icon: Icon,
  to,
  title,
  hint,
}: {
  icon?: LucideIcon;
  to: string;
  title: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Link to={to} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30">
      {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-foreground">{title}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
