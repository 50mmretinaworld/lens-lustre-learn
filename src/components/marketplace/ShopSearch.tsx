/**
 * Photo Marketplace — the big search (Owner, 28 Dec 2026): a category box, the words, search by picture, and quick
 * topics under it. While typing, matching topics and categories are offered.
 *
 * Categories are the site's one list (public.categories, useCategories). Topics are the tags really used by photos on
 * sale, so a suggestion never leads to an empty page.
 */
import { useId, useMemo, useRef, useState } from "react";
import { Camera, Check, ChevronDown, ImageUp, Images, Search, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/page-kit";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { useCategories } from "@/hooks/useCategories";
import { categoryIcon } from "@/lib/categories";
import { PICTURE_TYPES } from "@/lib/marketplace/picture";
import { cn } from "@/lib/utils";

interface Props {
  typed: string;
  onType: (v: string) => void;
  onSearch: (v: string) => void;
  cat: string | null;
  onCat: (slug: string | null) => void;
  topics: { tag: string; photos: number }[];
  onTopic: (tag: string) => void;
  onPicture: (file: File) => void;
}

const heading = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function ShopSearch({ typed, onType, onSearch, cat, onCat, topics, onTopic, onPicture }: Props) {
  const { data: cats = [] } = useCategories();
  const [byPicture, setByPicture] = useState(false);
  const [focus, setFocus] = useState(false);
  const [at, setAt] = useState(-1);
  const list = useId();
  const chosen = cats.find((c) => c.slug === cat);
  const ChosenIcon = chosen ? categoryIcon(chosen.icon_name) : Images;

  const ideas = useMemo(() => {
    const w = typed.trim().toLowerCase();
    if (w.length < 2) return [];
    const c = cats.filter((x) => x.name.toLowerCase().includes(w)).slice(0, 3)
      .map((x) => ({ key: `c:${x.slug}`, word: x.name, note: "Category", go: () => { onType(""); onSearch(""); onCat(x.slug); } }));
    const t = topics.filter((x) => x.tag.includes(w)).slice(0, 5)
      .map((x) => ({ key: `t:${x.tag}`, word: heading(x.tag), note: x.photos === 1 ? "1 photo" : `${x.photos} photos`, go: () => { onType(""); onTopic(x.tag); } }));
    return [...c, ...t];
  }, [typed, cats, topics, onCat, onSearch, onTopic, onType]);
  const open = focus && ideas.length > 0;

  const submit = () => { setFocus(false); setAt(-1); if (at >= 0 && ideas[at]) ideas[at].go(); else onSearch(typed.trim()); };

  return (
    <div className="mx-auto w-full max-w-4xl">
      <form role="search" onSubmit={(e) => { e.preventDefault(); submit(); }}
        className="mp-search relative flex h-14 items-stretch rounded-2xl md:h-16">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" aria-label={`Category: ${chosen?.name ?? "All photos"}`}
              className="h-full shrink-0 gap-2 rounded-l-2xl rounded-r-none border-r border-border px-3.5 text-[15px] font-medium md:min-w-44 md:justify-start md:px-5">
              <ChosenIcon aria-hidden />
              <span className="hidden max-w-36 truncate md:inline">{chosen?.name ?? "All photos"}</span>
              <ChevronDown className="text-muted-foreground md:ml-auto" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={8} className={cn(MP_THEME, "max-h-[min(26rem,60vh)] w-64 overflow-y-auto rounded-xl p-1.5")}>
            <DropdownMenuItem className="min-h-11 gap-3 rounded-lg" onSelect={() => onCat(null)}>
              <Images className="h-4 w-4" aria-hidden /> All photos {!cat && <Check className="ml-auto h-4 w-4 text-primary" aria-hidden />}
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11 gap-3 rounded-lg" onSelect={() => setByPicture(true)}>
              <ImageUp className="h-4 w-4" aria-hidden /> Search by picture
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {cats.map((c) => {
              const Icon = categoryIcon(c.icon_name);
              return (
                <DropdownMenuItem key={c.slug} className="min-h-11 gap-3 rounded-lg" onSelect={() => onCat(c.slug)}>
                  <Icon className="h-4 w-4 text-muted-foreground" aria-hidden /> {c.name} {cat === c.slug && <Check className="ml-auto h-4 w-4 text-primary" aria-hidden />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <Input value={typed} type="search" enterKeyHint="search" placeholder="Search photos" aria-label="Search photos"
          role="combobox" aria-expanded={open} aria-controls={list} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${list}-${at}` : undefined}
          onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
          onChange={(e) => { onType(e.target.value.slice(0, 80)); setAt(-1); setFocus(true); }}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => (i + 1) % ideas.length); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i <= 0 ? ideas.length - 1 : i - 1)); }
            if (e.key === "Escape") setFocus(false);
          }}
          className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-4 text-base shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 [&::-webkit-search-cancel-button]:hidden" />
        {typed && (
          <Button type="button" variant="ghost" size="icon" aria-label="Clear search" className="h-full w-10 shrink-0 rounded-none text-muted-foreground" onClick={() => { onType(""); onSearch(""); }}><X /></Button>
        )}
        <Button type="button" variant="ghost" size="icon" aria-label="Search by picture" className="h-full w-12 shrink-0 rounded-none" onClick={() => setByPicture(true)}><Camera /></Button>
        <Button type="submit" aria-label="Search" className="h-full w-14 shrink-0 rounded-l-none rounded-r-2xl px-0 md:w-16"><Search /></Button>

        {open && (
          <div id={list} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-40 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-left shadow-2xl">
            {ideas.map((x, i) => (
              <div key={x.key} id={`${list}-${i}`} role="option" aria-selected={at === i} onMouseDown={(e) => { e.preventDefault(); setFocus(false); x.go(); }}
                className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-foreground hover:bg-accent", at === i && "bg-accent")}>
                <Search className="h-4 w-4 text-muted-foreground" aria-hidden /> <span className="font-medium">{x.word}</span><span className="ml-auto text-xs text-muted-foreground">{x.note}</span>
              </div>
            ))}
          </div>
        )}
      </form>

      {topics.length > 0 && (
        <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:justify-center md:px-0 [&::-webkit-scrollbar]:hidden" role="group" aria-label="Popular topics">
          {topics.slice(0, 7).map((t) => (
            <Chip key={t.tag} on={false} onClick={() => onTopic(t.tag)}
              className="mp-quick tap-44 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold"><Search className="h-3.5 w-3.5" aria-hidden />{heading(t.tag)}</Chip>
          ))}
        </div>
      )}
      <PictureDialog open={byPicture} onOpenChange={setByPicture} onPicture={(f) => { setByPicture(false); onPicture(f); }} />
    </div>
  );
}

function PictureDialog({ open, onOpenChange, onPicture }: { open: boolean; onOpenChange: (o: boolean) => void; onPicture: (f: File) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(MP_THEME, "max-w-md rounded-2xl")}>
        <DialogHeader>
          <DialogTitle>Search by picture</DialogTitle>
          <DialogDescription>We find the same photo first, then photos that look like it.</DialogDescription>
        </DialogHeader>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onPicture(f); }}
          className={cn("flex flex-col items-center gap-4 rounded-xl border-2 border-dashed border-border px-6 py-10 text-center", over && "border-primary bg-primary/5")}>
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><ImageUp className="h-6 w-6" aria-hidden /></span>
          <p className="hidden text-sm text-muted-foreground md:block">Drop a picture here, or</p>
          <Button type="button" className="h-11 rounded-full px-6" onClick={() => file.current?.click()}><Upload /> Choose a picture</Button>
          <input ref={file} type="file" accept={PICTURE_TYPES} className="sr-only" aria-label="Choose a picture" tabIndex={-1}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPicture(f); }} />
        </div>
        <p className="text-center text-xs text-muted-foreground">JPG, PNG or WebP, up to 25 MB. Your picture stays on your device.</p>
      </DialogContent>
    </Dialog>
  );
}
