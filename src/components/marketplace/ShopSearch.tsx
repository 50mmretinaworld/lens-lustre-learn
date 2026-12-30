/**
 * Photo Marketplace — the big search (design approved by the Owner, 28 Dec 2026): a category box, the words, and search
 * by picture. While typing, photos (by the number in the watermark, or the title) come with a small picture, then
 * photographers, categories and topics. Its words and parts are set in Admin →
 * Marketplace → Search. Suggested topics are the tags really used by photos on sale, so none leads to an empty page.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import { Camera, Check, ChevronDown, Images, Search, Upload, UserRound, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { useShop } from "@/components/marketplace/ShopFrame";
import { photosWord } from "@/components/marketplace/ShopHome";
import { categoryIcon } from "@/lib/categories";
import { iconName, type ShopCategory } from "@/lib/marketplace/page";
import { PICTURE_MAX_MB, PICTURE_TYPES } from "@/lib/marketplace/picture";
import { previewUrl } from "@/lib/marketplace/photos";
import { fromPrices } from "@/lib/marketplace/money";
import { photoNo } from "@/lib/marketplace/photos";
import { photoShopPath, sellerShopPath, shopFind, shopPhotos } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

interface Props {
  typed: string;
  onType: (v: string) => void;
  onSearch: (v: string) => void;
  cat: string | null;
  onCat: (id: string | null) => void;
  cats: (ShopCategory & { photos: number })[];
  /** Tags of photos on sale, for the suggestions. */
  tags: { tag: string; photos: number }[];
  /** The quick topics under the box; none on the results page. */
  topics?: string[];
  onTopic: (word: string) => void;
  onPicture: (file: File) => void;
  /**
   * On a photographer's or collection page (work 52): while typing, "Search in <name>" comes first and Enter searches there;
   * "Search in the whole shop" second. `label` is what follows "Search in".
   */
  scope?: { label: ReactNode; onSearch: (v: string) => void; onShop: (v: string) => void };
}

/** One line of the answers while typing. `label` = the words drawn when they are more than plain text (a name with its badge). */
interface Idea { key: string; Icon: typeof Search; word: string; note: string; go: () => void; pic?: string | null; face?: boolean; line?: string; label?: ReactNode }

const heading = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function ShopSearch({ typed, onType, onSearch, cat, onCat, cats, tags, topics = [], onTopic, onPicture, scope }: Props) {
  const { page: { search: s, who }, may, ready } = useShop();
  const withPicture = s.picture && ready && (may.picture || who.picture === "all");
  const [byPicture, setByPicture] = useState(false);
  const cam = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState(false);
  const [at, setAt] = useState(-1);
  const list = useId();
  const chosen = cats.find((c) => c.id === cat);
  const ChosenIcon = chosen ? categoryIcon(iconName(chosen.icon)) : Images;

  const navigate = useNavigate();
  const w = typed.trim().toLowerCase(), num = /^#[0-9a-f]/.test(w);
  const [asked, setAsked] = useState("");
  useEffect(() => { const t = setTimeout(() => setAsked(w), 180); return () => clearTimeout(t); }, [w]);
  const found = useQuery({ queryKey: ["marketplace", "find", asked], queryFn: () => shopFind(asked), enabled: s.suggest && (num || asked.length > 1), staleTime: 60_000, retry: false, placeholderData: (old) => old }).data;
  const ideas = useMemo((): Idea[] => {
    // this photographer's or collection's photos first, then the whole shop; the other answers follow (work 52)
    const here: Idea[] = scope && w ? [
      { key: "s:here", Icon: Search, word: `Search in ${typed.trim()}`, label: <>Search in {scope.label}</>, note: "", go: () => scope.onSearch(typed.trim()) },
      { key: "s:shop", Icon: Search, word: "Search in the whole shop", note: "", go: () => scope.onShop(typed.trim()) },
    ] : [];
    if (!s.suggest || (w.length < 2 && !num)) return here;
    // the last answer stays until the next one is here; what no longer fits is left out at once
    const p = (found?.photos ?? []).filter((x) => (num ? x.id.includes(w.slice(1)) : x.title.toLowerCase().includes(w) || x.id.startsWith(w)))
      .map((x) => ({ key: `p:${x.id}`, pic: previewUrl(x.preview_key), Icon: Images, word: x.title, line: `${x.seller_name ?? ""}, ${x.sold_out ? "Sold out" : fromPrices(x)}`, note: photoNo(x.id), go: () => { onType(""); navigate(photoShopPath(x.id)); } }));
    if (num) return [...here, ...p];
    // photographers first, with their picture (work 54; drawing "Shop: Search and front page")
    const u = (found?.people ?? []).filter((x) => (x.name ?? "").toLowerCase().includes(w) || (x.handle ?? "").toLowerCase().startsWith(w.replace(/^@/, "")))
      .map((x): Idea => ({ key: `u:${x.id}`, Icon: UserRound, pic: x.avatar, face: true, word: x.name ?? "", label: <MemberName userId={x.id} name={x.name} />,
        line: `Photographer, ${photosWord(x.photos)}`, note: "", go: () => { onType(""); navigate(sellerShopPath({ seller_handle: x.handle, seller_id: x.id })); } }));
    const c = cats.filter((x) => x.name.toLowerCase().includes(w)).slice(0, 3)
      .map((x) => ({ key: `c:${x.id}`, Icon: categoryIcon(iconName(x.icon)), word: x.name, note: "Category", go: () => { onType(""); onCat(x.id); } }));
    const t = tags.filter((x) => x.tag.includes(w)).slice(0, 5)
      .map((x) => ({ key: `t:${x.tag}`, Icon: Search, word: heading(x.tag), note: photosWord(x.photos), go: () => { onType(""); onTopic(x.tag); } }));
    return [...here, ...u, ...p, ...c, ...t];
  }, [w, num, found, cats, tags, s.suggest, onCat, onTopic, onType, navigate, scope, typed]);
  const none = num && s.suggest && asked === w && found !== undefined && !ideas.length;
  const open = focus && (ideas.length > 0 || none);

  const submit = () => { setFocus(false); setAt(-1); if (open && at >= 0 && ideas[at]) ideas[at].go(); else (scope?.onSearch ?? onSearch)(typed.trim()); };
  const row = (on: boolean, icon: ReactNode, word: string, note: string, go: () => void, key?: string) => (
    <DropdownMenuItem key={key} className={cn("min-h-11 gap-3", on && "bg-accent font-semibold")} onSelect={go}>
      {icon}<span className="min-w-0 flex-1 truncate">{word}</span>{on ? <Check className="h-4 w-4" aria-hidden /> : <span className="text-xs text-muted-foreground">{note}</span>}
    </DropdownMenuItem>
  );

  return (
    <>
      <form role="search" className="find" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {s.cats && (
          <DropdownMenu>
            <div className="pickcat">
              <DropdownMenuTrigger asChild>
                <button type="button" className="cat" aria-label={`Category: ${chosen?.name ?? "All photos"}`}>
                  <ChosenIcon className="ic" size={21} aria-hidden /><span>{chosen?.name ?? "All photos"}</span><ChevronDown className="ic" size={17} aria-hidden />
                </button>
              </DropdownMenuTrigger>
            </div>
            <DropdownMenuContent align="start" sideOffset={8} className={cn(MP_THEME, "max-h-[min(27rem,60vh)] w-[270px] overflow-y-auto p-2")}>
              {row(!cat, <Images className="h-5 w-5" aria-hidden />, "All photos", "", () => onCat(null))}
              {cats.map((c) => {
                const Icon = categoryIcon(iconName(c.icon));
                return row(cat === c.id, <Icon className="ml-3 h-5 w-5" aria-hidden />, c.name, String(c.photos), () => onCat(c.id), c.id);
              })}
              {withPicture && <><DropdownMenuSeparator />{row(false, <Camera className="h-5 w-5" aria-hidden />, "Search with a picture", "", () => setByPicture(true))}</>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <div className="box">
          <input value={typed} type="text" enterKeyHint="search" placeholder={s.hint} aria-label={s.hint || "Search photos"} autoComplete="off" maxLength={80}
            role="combobox" aria-expanded={open} aria-controls={list} aria-autocomplete="list" aria-activedescendant={open && at >= 0 ? `${list}-${at}` : undefined}
            onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
            onChange={(e) => { onType(e.target.value); setAt(-1); setFocus(true); }}
            onKeyDown={(e) => {
              if (!open || !ideas.length) return;
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => (i + 1) % ideas.length); }
              if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i <= 0 ? ideas.length - 1 : i - 1)); }
              if (e.key === "Escape") setFocus(false);
            }} />
          {typed && <button type="button" className="cam" aria-label="Clear search" onClick={() => { onType(""); (scope?.onSearch ?? onSearch)(""); }}><X size={20} aria-hidden /></button>}
          {withPicture && <button ref={cam} type="button" className="cam" aria-label="Search with a picture" onClick={() => setByPicture(true)}><Camera size={23} aria-hidden /></button>}
          <button type="submit" className="hit" aria-label="Search"><Search size={23} aria-hidden /></button>
          {open && (
            <div id={list} role="listbox" aria-label="Suggestions" className="ideas">
              {ideas.map((x, i) => (
                <div key={x.key} id={`${list}-${i}`} role="option" aria-selected={at === i} className={at === i ? "now" : undefined}
                  onMouseDown={(e) => { e.preventDefault(); setFocus(false); x.go(); }}>
                  {x.pic ? <OptimizedImage src={x.pic} alt="" className={x.face ? "face" : undefined} /> : <x.Icon size={18} aria-hidden />}<span><b>{x.label ?? x.word}</b>{x.line && <i>{x.line}</i>}</span><small>{x.note}</small>
                </div>
              ))}
              {none && <p>No photo on sale has this number.</p>}
            </div>
          )}
        </div>
      </form>
      {topics.length > 0 && (
        <div className="topics" role="group" aria-label="Popular topics" data-edit="topics">
          {topics.map((t) => <button key={t} type="button" onClick={() => onTopic(t)}><Search size={16} aria-hidden />{heading(t)}</button>)}
        </div>
      )}
      <PictureDialog open={byPicture} onClosed={() => cam.current?.focus()} onOpenChange={setByPicture} onPicture={(f) => { setByPicture(false); onPicture(f); }} />
    </>
  );
}

function PictureDialog({ open, onOpenChange, onPicture, onClosed }: { onClosed: () => void; open: boolean; onOpenChange: (o: boolean) => void; onPicture: (f: File) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const samples = (useQuery({ queryKey: ["marketplace", "samples"], queryFn: () => shopPhotos({ limit: 3 }).then((r) => r.rows), staleTime: 300_000, enabled: open }).data ?? []).filter((p) => previewUrl(p.preview_key));
  const trySample = async (url: string) => {
    setBusy(true); setFailed(false);
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(String(r.status));
      onPicture(new File([await r.blob()], "sample.webp", { type: "image/webp" }));
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(MP_THEME, "max-w-md")} onCloseAutoFocus={(e) => { e.preventDefault(); onClosed(); }}>
        <DialogHeader>
          <DialogTitle>Search with a picture</DialogTitle>
          <DialogDescription className="sr-only">We find the same photo first, then photos that look like it.</DialogDescription>
        </DialogHeader>
        {/* design 28 Dec: one dashed box that is the button; a picture can also be dropped on it */}
        <button type="button" onClick={() => file.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onPicture(f); }}
          className={cn("grid justify-items-center gap-1 rounded-[var(--mps-rad,10px)] border-2 border-dashed border-input p-6 text-center font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", over && "border-primary bg-primary/5")}>
          <Upload className="h-[26px] w-[26px]" aria-hidden />
          <span>Choose a picture</span>
          <span className="text-[13px] font-normal text-muted-foreground">JPG, PNG or WebP, up to {PICTURE_MAX_MB} MB. It stays on your device.</span>
        </button>
        <input ref={file} type="file" accept={PICTURE_TYPES} className="sr-only" aria-label="Choose a picture" tabIndex={-1}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPicture(f); }} />
        {samples.length > 0 && (
          <div className="space-y-2">
            <p className="text-[15px]">Or try one of these</p>
            <div className="flex gap-2">
              {samples.map((p) => (
                <button key={p.id} type="button" aria-label="Try this picture" className="flex-1 overflow-hidden rounded-md" disabled={busy} onClick={() => void trySample(previewUrl(p.preview_key)!)}>
                  <OptimizedImage src={previewUrl(p.preview_key)!} alt="" className="h-[76px] w-full object-cover" />
                </button>
              ))}
            </div>
            {failed && <p role="alert" className="text-sm text-destructive">This picture could not be opened. Please choose your own.</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
