/**
 * /marketplace — the Photo Marketplace shop (step 3, SQL 20261224_8020; design v2, Owner 25 Dec 2026).
 *
 * Search, topics, filters (shape, main colour), sort and more photos as you scroll. The address keeps the search
 * (?q=, ?tag=, ?sort=, ?shape=, ?colour=) so a link can be shared. Collections show at the top until someone searches. The database decides who may see the shop (mp_shop_open: switch Everyone → anyone, Selected → listed
 * members, admins always); a closed shop shows "not open yet".
 *
 * Phones: a slim frosted search bar sticks to the top while the photos scroll; topics scroll sideways; a 2-column
 * masonry gallery. Wider screens: 3–4 columns, title and price shown on hover. Look: src/styles/marketplace.css.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownUp, Camera, ImageOff, Loader2, Search, ShoppingBag, SlidersHorizontal, X } from "lucide-react";
import { isNativeCapacitorApp, isNativeIOSApp } from "@/lib/native/authDeepLink";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/page-kit";
import { CollectionRow } from "@/components/marketplace/CollectionCard";
import { ChosenFilters, FilterPanel, FilterSheet } from "@/components/marketplace/ShopFilters";
import { GallerySkeleton, MP_THEME, ShopClosed, ShopEmpty, ShopGallery } from "@/components/marketplace/ShopParts";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { marketErrorText } from "@/lib/marketplace/api";
import { asColour, asShape, ShopClosedError, shopCollections, shopPhotos, shopTags, SORT_WORDS, type ShopCollection, type ShopPhoto, type ShopSort, useShopNoindex } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

const SORTS = Object.keys(SORT_WORDS) as ShopSort[];

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string }
  | { state: "ready"; rows: ShopPhoto[]; total: number };

/** Topic pill: the shared Chip, rounded like a pill, with a 44 px touch area. */
const pill = "tap-44 h-9 shrink-0 rounded-full border-transparent bg-secondary px-4 text-sm font-medium text-secondary-foreground hover:border-transparent";
const pillOn = "tap-44 h-9 shrink-0 rounded-full border-transparent bg-foreground px-4 text-sm font-semibold text-background hover:border-transparent hover:text-background";

export default function MarketplaceShop() {
  const noindex = useShopNoindex();
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tag = params.get("tag");
  const sortParam = params.get("sort") as ShopSort | null;
  const sort: ShopSort = sortParam && SORTS.includes(sortParam) ? sortParam : "new";

  const shape = asShape(params.get("shape"));
  const colour = asColour(params.get("colour"));

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const [tags, setTags] = useState<{ tag: string; photos: number }[]>([]);
  const [colls, setColls] = useState<ShopCollection[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typed, setTyped] = useState(q);
  const ask = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => setTyped(q), [q]);

  const fetchPage = useCallback(async () => {
    const mine = ++ask.current;
    setLoad((l) => (l.state === "ready" ? l : { state: "loading" }));
    try {
      const r = await shopPhotos({ q, tag, sort, shape, colour, offset: 0 });
      if (mine === ask.current) setLoad({ state: "ready", rows: r.rows, total: r.total });
    } catch (e) {
      if (mine !== ask.current) return;
      setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });
    }
  }, [q, tag, sort, shape, colour]);

  useEffect(() => { void fetchPage(); }, [fetchPage]);
  useEffect(() => { shopTags(16).then(setTags).catch(() => setTags([])); }, []);
  useEffect(() => { shopCollections({ limit: 4 }).then(setColls).catch(() => setColls([])); }, []);

  // two quick taps (a shape, then a colour) come before the page is drawn again: each change starts from the last one
  const latest = useRef(params);
  useEffect(() => { latest.current = params; }, [params]);
  const change = (edit: (p: URLSearchParams) => void) => {
    const next = new URLSearchParams(latest.current);
    edit(next);
    latest.current = next;
    setParams(next, { replace: true });
  };
  const set = (k: string, v: string | null) => change((p) => { if (v) p.set(k, v); else p.delete(k); });

  const canMore = load.state === "ready" && load.rows.length < load.total && load.rows.length < 5000;
  const showMore = useCallback(async () => {
    if (load.state !== "ready" || more) return;
    setMore(true);
    try {
      const r = await shopPhotos({ q, tag, sort, shape, colour, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      setLoad({ state: "ready", rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    } finally {
      setMore(false);
    }
  }, [load, more, q, tag, sort, shape, colour]);

  // more photos arrive on their own as the end of the gallery comes near (the button stays for keyboards)
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void showMore(); }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [canMore, showMore]);

  if (load.state === "closed") return <ShopClosed />;

  const filtered = Boolean(q || tag || shape || colour);
  const chosen = (shape ? 1 : 0) + (colour ? 1 : 0);
  const clearFilters = () => change((p) => { p.delete("shape"); p.delete("colour"); });
  const pick = { shape, colour, onShape: (s: string | null) => set("shape", s), onColour: (c: string | null) => set("colour", c) };
  const clearAll = () => { setTyped(""); change((p) => { for (const k of [...p.keys()]) p.delete(k); }); };
  // the web's top bar sticks, so the search bar sits under it; in the apps the top bar scrolls away
  const stickTop = isNativeCapacitorApp() ? "top-[var(--safe-top)]" : "top-[calc(var(--safe-top)+var(--frame-top))]";

  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO
        title="Photo Marketplace — licences for real photographers' photos"
        description="Buy a Standard or Extended licence for photos by 50mm Retina World photographers. Watermarked previews; the full photo after payment."
        noindex={noindex}
      />
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 md:px-6 md:pt-10">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="mp-display text-[2rem] md:text-5xl">
              Photo <span className="text-primary">Marketplace</span>
            </h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground md:text-base">
              <span className="sm:hidden">Licences from real photographers.</span>
              <span className="hidden sm:inline">Licences for photos by 50mm Retina World photographers. Every photo is checked by our team before it goes on sale.</span>
            </p>
          </div>
          {/* shop shortcuts: my purchases + selling (selling is not offered in the iPhone app) */}
          {user && (
            <nav aria-label="Your marketplace" className="flex shrink-0 items-center gap-2 pt-1">
              <Button asChild variant="secondary" className="h-11 w-11 rounded-full px-0 md:w-auto md:px-4">
                <Link to="/marketplace/purchases" aria-label="My purchases"><ShoppingBag /><span className="hidden md:inline">My purchases</span></Link>
              </Button>
              {!isNativeIOSApp() && (
                <Button asChild variant="secondary" className="h-11 w-11 rounded-full px-0 md:w-auto md:px-4">
                  <Link to="/marketplace/sell" aria-label="Sell your photos"><Camera /><span className="hidden md:inline">Sell your photos</span></Link>
                </Button>
              )}
            </nav>
          )}
        </header>

        <div className={cn("mp-glass sticky z-30 -mx-4 mt-4 px-4 py-2.5 md:-mx-6 md:mt-7 md:px-6", stickTop)}>
          <div className="flex items-center gap-2">
            <form role="search" className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); set("q", typed.trim() || null); }}>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value.slice(0, 80))}
                placeholder={isMobile ? "Search photos" : "Search photos, places, photographers"}
                aria-label="Search photos"
                type="search"
                className="h-12 rounded-full border-border bg-card pl-11 pr-12 text-[15px] shadow-none [&::-webkit-search-cancel-button]:hidden"
                enterKeyHint="search"
              />
              {typed && (
                <Button type="button" variant="ghost" size="icon" aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 h-9 w-9 -translate-y-1/2 rounded-full text-muted-foreground"
                  onClick={() => { setTyped(""); set("q", null); }}>
                  <X />
                </Button>
              )}
            </form>
            <Button variant="outline" className="relative h-12 w-12 shrink-0 rounded-full border-border bg-card px-0 md:w-auto md:px-5"
              aria-label={chosen ? `Filters, ${chosen} chosen` : "Filters"} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
              <SlidersHorizontal /><span className="hidden md:inline">Filters</span>
              {chosen > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground md:static">{chosen}</span>}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-12 w-12 shrink-0 rounded-full border-border bg-card px-0 md:w-auto md:px-5" aria-label={`Sort: ${SORT_WORDS[sort]}`}>
                  <ArrowDownUp /><span className="hidden md:inline">{SORT_WORDS[sort]}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className={cn(MP_THEME, "w-60 rounded-xl p-1.5")}>
                <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={sort} onValueChange={(v) => set("sort", v === "new" ? null : v)}>
                  {SORTS.map((s) => <DropdownMenuRadioItem key={s} value={s} className="min-h-11 rounded-lg">{SORT_WORDS[s]}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {filtersOpen && !isMobile && <FilterPanel id="mp-filters" {...pick} />}
        {isMobile && <FilterSheet open={filtersOpen} onOpenChange={setFiltersOpen} count={load.state === "ready" ? load.total : null} onClear={clearFilters} {...pick} />}

        {tags.length > 0 && (
          // phones: one row that scrolls sideways; wider screens: wrapped
          <div className="-mx-4 mt-1 flex gap-2 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden" role="group" aria-label="Topics">
            <Chip on={!tag} onClick={() => set("tag", null)} className={!tag ? pillOn : pill}>All</Chip>
            {tags.map((t) => (
              <Chip key={t.tag} on={tag === t.tag} onClick={() => set("tag", tag === t.tag ? null : t.tag)} className={tag === t.tag ? pillOn : pill}>#{t.tag}</Chip>
            ))}
          </div>
        )}

        {!filtered && load.state === "ready" && <CollectionRow rows={colls} />}

        <div className="mt-4 md:mt-6">
          {load.state === "error" && <Alert variant="destructive" className="mb-4"><AlertDescription>{load.message}</AlertDescription></Alert>}

          {load.state === "loading" && (
            <div aria-busy="true">
              <span className="sr-only" role="status">Loading photos</span>
              <GallerySkeleton />
            </div>
          )}

          {load.state === "ready" && (
            <>
              <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
                <span className="font-semibold text-foreground">{load.total === 1 ? "1 photo" : `${load.total.toLocaleString("en-IN")} photos`}</span>
                {q ? <> for “{q}”</> : null}{tag ? <> in #{tag}</> : null}
              </p>
              <ChosenFilters {...pick} onClear={clearFilters} />
              {load.rows.length === 0 ? (
                filtered ? (
                  <ShopEmpty icon={<Search />} title="No photos match" action={<Button variant="secondary" className="rounded-full px-6" onClick={clearAll}>Show all photos</Button>}>
                    Try another word, a different topic, or fewer filters.
                  </ShopEmpty>
                ) : (
                  <ShopEmpty icon={<ImageOff />} title="No photos on sale yet"
                    action={user && !isNativeIOSApp() ? <Button asChild className="rounded-full px-6"><Link to="/marketplace/sell">Sell your photos</Link></Button> : undefined}>
                    Photographers are adding their first photos. Please come back soon.
                  </ShopEmpty>
                )
              ) : (
                <ShopGallery rows={load.rows} />
              )}
              {canMore && (
                <div ref={sentinel} className="mt-10 flex justify-center">
                  <Button variant="secondary" className="h-11 rounded-full px-7" onClick={() => void showMore()} disabled={more}>
                    {more && <Loader2 className="animate-spin" />} Show more photos
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
