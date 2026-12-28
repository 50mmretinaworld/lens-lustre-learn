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
import { Chip } from "@/components/ui/page-kit";
import { CollectionRow } from "@/components/marketplace/CollectionCard";
import { ChosenFilters, FilterPanel, FilterSheet } from "@/components/marketplace/ShopFilters";
import { GallerySkeleton, MP_THEME, ShopClosed, ShopEmpty, ShopGallery } from "@/components/marketplace/ShopParts";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { marketErrorText } from "@/lib/marketplace/api";
import { asColour, asShape, ShopClosedError, shopByPicture, shopCollections, shopPhotos, shopTags, SORT_WORDS, type ShopCollection, type ShopPhoto, type ShopSort, useShopNoindex } from "@/lib/marketplace/shop";
import { readPicture } from "@/lib/marketplace/picture";
import { previewUrl } from "@/lib/marketplace/photos";
import { useCategories } from "@/hooks/useCategories";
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
  const cat = params.get("cat");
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
      const r = await shopPhotos({ q, tag, cat, sort, shape, colour, offset: 0 });
      if (mine === ask.current) setLoad({ state: "ready", rows: r.rows, total: r.total });
    } catch (e) {
      if (mine !== ask.current) return;
      setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });
    }
  }, [q, tag, cat, sort, shape, colour]);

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
      const r = await shopPhotos({ q, tag, cat, sort, shape, colour, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      setLoad({ state: "ready", rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    } finally {
      setMore(false);
    }
  }, [load, more, q, tag, cat, sort, shape, colour]);

  // search by picture: measured here, never uploaded
  const { data: cats = [] } = useCategories();
  const [pic, setPic] = useState<null | { url: string; state: "busy" } | { url: string; state: "ready"; rows: ShopPhoto[]; same: number } | { url: string; state: "error"; message: string }>(null);
  const picUrl = pic?.url;
  useEffect(() => () => { if (picUrl) URL.revokeObjectURL(picUrl); }, [picUrl]);
  const findPicture = async (f: File) => {
    const url = URL.createObjectURL(f);
    setPic({ url, state: "busy" });
    try { const r = await shopByPicture(await readPicture(f)); setPic({ url, state: "ready", ...r }); }
    catch (e) { setPic({ url, state: "error", message: marketErrorText(e) }); }
  };

  // more photos arrive on their own as the end of the gallery comes near (the button stays for keyboards)
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void showMore(); }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [canMore, showMore]);

  if (load.state === "closed") return <ShopClosed />;

  const filtered = Boolean(q || tag || cat || shape || colour);
  const chosen = (shape ? 1 : 0) + (colour ? 1 : 0);
  const clearFilters = () => change((p) => { p.delete("shape"); p.delete("colour"); });
  const pick = { shape, colour, onShape: (s: string | null) => set("shape", s), onColour: (c: string | null) => set("colour", c) };
  const clearAll = () => { setTyped(""); change((p) => { for (const k of [...p.keys()]) p.delete(k); }); };
  // the web's top bar sticks, so the search bar sits under it; in the apps the top bar scrolls away
  const stickTop = isNativeCapacitorApp() ? "top-[var(--safe-top)]" : "top-[calc(var(--safe-top)+var(--frame-top))]";

  const heroSrc = previewUrl(colls[0]?.covers[0] ?? null);
  const catName = cats.find((c) => c.slug === cat)?.name;

  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO
        title="Photo Marketplace — licences for real photographers' photos"
        description="Buy a Standard or Extended licence for photos by 50mm Retina World photographers. Watermarked previews; the full photo after payment."
        noindex={noindex}
      />
      <section className="mp-hero relative" aria-labelledby="mp-h1">
        {heroSrc && <img src={heroSrc} alt="" aria-hidden className="mp-hero-photo absolute inset-0 h-full w-full object-cover" />}
        <div className="relative mx-auto w-full max-w-6xl px-4 pb-8 pt-4 md:px-6 md:pb-14 md:pt-6">
          {/* shop shortcuts: my purchases + selling (selling is not offered in the iPhone app) */}
          <nav aria-label="Your marketplace" className="flex min-h-11 justify-end gap-2">
            {user && (
              <Button asChild variant="ghost" className="mp-quick h-11 rounded-full px-4">
                <Link to="/marketplace/purchases"><ShoppingBag />My purchases</Link>
              </Button>
            )}
            {!isNativeIOSApp() && (
              <Button asChild variant="ghost" className="mp-quick h-11 rounded-full px-4">
                <Link to="/marketplace/sell"><Camera />Sell your photos</Link>
              </Button>
            )}
          </nav>
          <h1 id="mp-h1" className="mp-display mt-5 text-center text-[2rem] md:mt-8 md:text-6xl">Photo Marketplace</h1>
          <p className="mx-auto mb-6 mt-3 max-w-2xl text-balance text-center text-[15px] text-white/85 md:mb-8 md:text-lg">Licences for photos by real photographers. Our team checks every photo.</p>
          <ShopSearch typed={typed} onType={setTyped} onSearch={(v) => { setPic(null); set("q", v || null); }} cat={cat} onCat={(c) => { setPic(null); set("cat", c); }}
            topics={tags} onTopic={(t) => { setPic(null); change((p) => { p.delete("q"); p.set("tag", t); }); }} onPicture={(f) => void findPicture(f)} />
        </div>
      </section>
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 md:px-6">
        <div className={cn("mp-glass sticky z-30 -mx-4 px-4 py-2.5 md:-mx-6 md:px-6", stickTop)}>
          <div className="flex items-center gap-2">
            <div className="-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 pl-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Categories">
              <Chip on={!cat} onClick={() => set("cat", null)} className={!cat ? pillOn : pill}>All photos</Chip>
              {cats.map((c) => (
                <Chip key={c.slug} on={cat === c.slug} onClick={() => { setPic(null); set("cat", cat === c.slug ? null : c.slug); }} className={cat === c.slug ? pillOn : pill}>{c.name}</Chip>
              ))}
            </div>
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

        {!filtered && !pic && load.state === "ready" && <CollectionRow rows={colls} />}

        {pic && (
          <section aria-live="polite" className="mt-5">
            <div className="mb-5 flex items-center gap-4 rounded-2xl border border-border bg-card p-3">
              <img src={pic.url} alt="Your picture" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-bold">{pic.state === "busy" ? "Looking for your picture…" : pic.state === "error" ? "Search by picture did not work" : pic.same ? "We found your picture" : pic.rows.length ? "Photos like your picture" : "No photo like this one yet"}</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{pic.state === "error" ? pic.message : pic.state === "ready" && pic.same ? "The same photo is first, then photos that look like it." : pic.state === "ready" ? "Matched by colours and shape." : "This takes a moment."}</p>
              </div>
              <Button variant="secondary" size="icon" aria-label="Close picture search" className="h-11 w-11 shrink-0 rounded-full" onClick={() => setPic(null)}><X /></Button>
            </div>
            {pic.state === "busy" ? <GallerySkeleton /> : pic.state === "ready" ? <ShopGallery rows={pic.rows} /> : null}
          </section>
        )}

        <div className={cn("mt-4 md:mt-6", pic && "hidden")}>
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
                {q ? <> for “{q}”</> : null}{tag ? <> in #{tag}</> : null}{catName ? <> in {catName}</> : null}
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
