/**
 * Photo Marketplace — the shape and colour filters (design approved by the Owner, 26 Dec 2026).
 * Computers and tablets: a panel under the search bar. Phones: a sheet from the bottom with "Show N photos".
 * The chosen filters stay above the photos, each with its own ✕.
 */
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { SHAPE_WORDS, SHOP_COLOURS, type ShopColour, type ShopShape } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

export interface FilterPick { shape: ShopShape | null; colour: ShopColour | null }
type Pick = FilterPick & { onShape: (s: ShopShape | null) => void; onColour: (c: ShopColour | null) => void };

const FRAME: Record<ShopShape, string> = { landscape: "h-[13px] w-5", portrait: "h-[18px] w-3", square: "h-[15px] w-[15px]", panorama: "h-[9px] w-[26px]" };
const focus = "outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring";

function Option({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn("tap-44 inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm transition-colors xl:px-[11px]", focus,
        on ? "bg-foreground font-semibold text-background" : "bg-secondary font-medium text-secondary-foreground hover:bg-accent")}>
      {children}
    </button>
  );
}

function Shapes({ shape, onShape }: Pick) {
  return (
    <div role="group" aria-label="Shape">
      <p className="mb-2.5 text-[13px] font-semibold">Shape</p>
      <div className="flex flex-wrap gap-1.5">
        <Option on={!shape} onClick={() => onShape(null)}>Any</Option>
        {(Object.keys(SHAPE_WORDS) as ShopShape[]).map((s) => (
          <Option key={s} on={shape === s} onClick={() => onShape(shape === s ? null : s)}>
            <span aria-hidden className={cn("inline-block shrink-0 rounded-[3px] border-2 border-current", FRAME[s])} />{SHAPE_WORDS[s]}
          </Option>
        ))}
      </div>
    </div>
  );
}

export function Swatch({ colour, className }: { colour: ShopColour; className?: string }) {
  const c = SHOP_COLOURS.find((x) => x.key === colour);
  return <span aria-hidden className={cn("inline-block shrink-0 rounded-full ring-1 ring-inset ring-foreground/20", className)} style={{ background: c?.swatch }} />;
}

function Colours({ colour, onColour, className }: Pick & { className: string }) {
  return (
    <div role="group" aria-label="Main colour">
      <p className="mb-2.5 text-[13px] font-semibold">Main colour</p>
      <div className={cn("grid gap-y-3", className)}>
        {SHOP_COLOURS.map((c) => {
          const on = colour === c.key;
          return (
            <button key={c.key} type="button" aria-pressed={on} aria-label={c.word} onClick={() => onColour(on ? null : c.key)}
              className={cn("flex min-h-11 flex-col items-center gap-1.5 rounded-lg text-xs", focus, on ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <Swatch colour={c.key} className={cn("h-9 w-9", on && "outline outline-2 outline-offset-[3px] outline-primary")} />
              <span aria-hidden>{c.key === "bw" ? "B & W" : c.word}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Computers and tablets. */
export function FilterPanel({ id, ...p }: Pick & { id: string }) {
  return (
    <section id={id} aria-label="Filters" className="mb-3 mt-2.5 grid gap-5 rounded-2xl border border-border bg-card p-5 xl:grid-cols-[max-content_minmax(0,1fr)] xl:gap-7">
      <Shapes {...p} />
      <Colours {...p} className="grid-cols-12" />
    </section>
  );
}

/** Phones. `count` null = still counting. */
export function FilterSheet({ open, onOpenChange, count, onClear, ...p }: Pick & { open: boolean; onOpenChange: (o: boolean) => void; count: number | null; onClear: () => void }) {
  const any = Boolean(p.shape || p.colour);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className={cn(MP_THEME, "max-h-[85dvh] overflow-y-auto rounded-t-2xl px-4 pb-[calc(1.25rem+var(--safe-bottom))] pt-3 [&>button]:hidden")}>
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-muted-foreground/40" />
        <SheetHeader className="text-left">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <SheetTitle>Filters</SheetTitle>
            {any && <Button variant="link" className="tap-44 h-8 px-0" onClick={onClear}>Clear all</Button>}
          </div>
          <SheetDescription className="sr-only">Choose a shape and a main colour. The photos change at once.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-5">
          <Shapes {...p} />
          <Colours {...p} className="grid-cols-6" />
          <Button className="h-12 w-full rounded-full text-base font-semibold" onClick={() => onOpenChange(false)}>
            {count === null ? "Show photos" : count === 1 ? "Show 1 photo" : `Show ${count.toLocaleString("en-IN")} photos`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The chosen filters, above the photos. */
export function ChosenFilters({ shape, colour, onShape, onColour, onClear }: Pick & { onClear: () => void }) {
  if (!shape && !colour) return null;
  const chip = cn("tap-44 inline-flex h-9 items-center gap-2 rounded-full bg-secondary px-3.5 text-sm font-medium text-secondary-foreground hover:bg-accent", focus);
  const word = SHOP_COLOURS.find((c) => c.key === colour)?.word;
  return (
    <div className="mb-3.5 flex flex-wrap items-center gap-2" role="group" aria-label="Chosen filters">
      {shape && <button type="button" className={chip} onClick={() => onShape(null)} aria-label={`Remove filter: ${SHAPE_WORDS[shape]}`}>{SHAPE_WORDS[shape]} <X className="h-3.5 w-3.5" aria-hidden /></button>}
      {colour && <button type="button" className={chip} onClick={() => onColour(null)} aria-label={`Remove filter: ${word}`}><Swatch colour={colour} className="h-3.5 w-3.5" />{word} <X className="h-3.5 w-3.5" aria-hidden /></button>}
      <Button variant="link" className="h-9 px-1.5" onClick={onClear}>Clear all</Button>
    </div>
  );
}
