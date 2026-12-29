/**
 * /marketplace — the Photo Marketplace shop (design approved by the Owner, 28 Dec 2026; SQL 20261228_8160 and 8170).
 *
 * Without a search: the front page an admin edits (ShopHome). With one: the results. The address keeps the search
 * (?q=, ?tag=, ?cat=, ?sort=, ?shape=, ?colour=, ?all=1) so a link can be shared. The database decides who may see the
 * shop (mp_shop_open: switch Everyone → anyone, Selected → listed members, admins always).
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, SlidersHorizontal, X } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Button } from "@/components/ui/button";
import { ChosenFilters, FilterPanel, FilterSheet } from "@/components/marketplace/ShopFilters";
import { GallerySkeleton, MP_PAGE, ShopClosed } from "@/components/marketplace/ShopParts";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import { ShopHome, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { asSort, Results, SHAPES, SORTS } from "@/components/marketplace/ShopResults";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { marketErrorText } from "@/lib/marketplace/api";
import { pictureUrl } from "@/lib/marketplace/page";
import { readPicture } from "@/lib/marketplace/picture";
import {
  asColour, asShape, shopByPicture, shopTags, shopTopWords, SORT_WORDS, type ShopPhoto, useShopNoindex,
} from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

/** Any of these in the address means "show photos", not the front page. */
const RESULT_KEYS = ["q", "tag", "cat", "shape", "colour", "all"];

type Pic = { url: string } & ({ state: "busy" } | { state: "ready"; rows: ShopPhoto[]; same: number } | { state: "error"; message: string });

export default function MarketplaceShop() {
  const noindex = useShopNoindex();
  const shop = useShop();
  const { page } = shop;
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tag = params.get("tag");
  const cat = params.get("cat");
  const sort = asSort(params.get("sort"));
  const shape = asShape(params.get("shape"));
  const colour = asColour(params.get("colour"));

  const [typed, setTyped] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pic, setPic] = useState<Pic | null>(null);
  const showing = pic !== null || RESULT_KEYS.some((k) => params.get(k));

  useEffect(() => setTyped(q), [q]);

  const cats = shownCats(page, useShopCats());
  const tags = useQuery({ queryKey: ["marketplace", "tags"], queryFn: () => shopTags(40), staleTime: 300_000 }).data ?? [];
  const topWords = useQuery({ queryKey: ["marketplace", "top-words"], queryFn: () => shopTopWords(7), staleTime: 300_000, enabled: page.search.auto }).data;
  // the admin's own topics; the most searched words when they chose that; the most used tags when there is nothing yet
  const picked = page.search.auto && topWords?.length ? topWords : page.search.topics;
  const topics = picked.length ? picked : tags.slice(0, 7).map((t) => t.tag);

  // two quick taps (a shape, then a colour) come before the page is drawn again: each change starts from the last one
  const latest = useRef(params);
  useEffect(() => { latest.current = params; }, [params]);
  const change = useCallback((edit: (p: URLSearchParams) => void, push = false) => {
    const next = new URLSearchParams(latest.current);
    edit(next);
    if (![...RESULT_KEYS].some((k) => next.get(k)) && push) next.set("all", "1");
    latest.current = next;
    setPic(null);
    setParams(next, { replace: !push });
  }, [setParams]);
  const set = (k: string, v: string | null) => change((p) => { if (v) p.set(k, v); else p.delete(k); if (!v && k !== "sort") p.set("all", "1"); });
  const only = useCallback((k: string, v: string | null) => {
    change((p) => { for (const x of ["q", "tag", "cat", "all"]) p.delete(x); if (v) p.set(k, v); }, true);
  }, [change]);

  const picUrl = pic?.url;
  useEffect(() => () => { if (picUrl) URL.revokeObjectURL(picUrl); }, [picUrl]);
  const findPicture = async (f: File) => {
    const url = URL.createObjectURL(f);
    setPic({ url, state: "busy" });
    try { const r = await shopByPicture(await readPicture(f)); setPic({ url, state: "ready", ...r }); }
    catch (e) { setPic({ url, state: "error", message: marketErrorText(e) }); }
  };
  // a picture chosen in the search bar of another shop page arrives here
  const { state: sent } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const f = (sent as { picture?: unknown } | null)?.picture;
    if (!(f instanceof Blob)) return;
    navigate("/marketplace", { replace: true, state: null });
    void findPicture(f as File);
  }, [sent, navigate]);

  const search = (
    <ShopSearch typed={typed} onType={setTyped} onSearch={(v) => only("q", v || null)} cat={cat} onCat={(c) => only("cat", c)} cats={cats} tags={tags}
      topics={showing ? [] : topics} onTopic={(t) => (tags.some((x) => x.tag === t.toLowerCase()) ? only("tag", t.toLowerCase()) : only("q", t))} onPicture={(f) => void findPicture(f)} />
  );

  if (shop.ready && !shop.open) return <ShopClosed />;

  const chosen = (shape ? 1 : 0) + (colour ? 1 : 0);
  const pick = { shape, colour, onShape: (s: string | null) => set("shape", s), onColour: (c: string | null) => set("colour", c) };
  return (
    <main className={MP_PAGE}>
      <PageSEO title={page.seo.title} description={page.seo.text} ogImage={pictureUrl(page.seo.share) ?? undefined} noindex={noindex} />
      {!shop.ready ? (
        <div className="sec" aria-busy="true"><span className="sr-only" role="status">Loading</span><GallerySkeleton /></div>
      ) : !showing ? (
        <ShopHome search={search} />
      ) : (
        <>
          <div className="strip" data-edit="topics">
            <button type="button" className="back" onClick={() => { setTyped(""); setPic(null); latest.current = new URLSearchParams(); setParams({}); }}><ArrowLeft size={20} aria-hidden />Marketplace</button>
            <div className="grow">{search}</div>
          </div>
          {pic ? <PictureResult pic={pic} onClose={() => setPic(null)} /> : (
            <Results key={user?.id ?? "guest"} query={{ q, tag, cat, sort, shape, colour }} title={q ? `“${q}”` : tag ? `“${tag}”` : page.cats.find((c) => c.id === cat)?.name ?? "All photos"}
              onAll={() => { setTyped(""); change((p) => { for (const k of [...p.keys()]) p.delete(k); }, true); }}
              tools={(
                <div className="sorts">
                  {SHAPES.map(([k, w]) => <button key={w} type="button" aria-pressed={shape === k} className={shape === k ? "now" : undefined} onClick={() => set("shape", k)}>{w}</button>)}
                  <button type="button" aria-label={chosen ? `Filters, ${chosen} chosen` : "Filters"} aria-expanded={filtersOpen} className={cn("inline-flex items-center gap-2", colour && "now")} onClick={() => setFiltersOpen((o) => !o)}><SlidersHorizontal size={17} aria-hidden />Filters</button>
                  <select aria-label="Order" value={sort} onChange={(e) => set("sort", e.target.value === "new" ? null : e.target.value)}>
                    {SORTS.map((s) => <option key={s} value={s}>{SORT_WORDS[s]}</option>)}
                  </select>
                </div>
              )}
              filters={(total) => (
                <>
                  {filtersOpen && !isMobile && <FilterPanel id="mp-filters" {...pick} />}
                  {isMobile && <FilterSheet open={filtersOpen} onOpenChange={setFiltersOpen} count={total} onClear={() => change((p) => { p.delete("shape"); p.delete("colour"); p.set("all", "1"); })} {...pick} />}
                  <div className="cats2" role="group" aria-label="Categories">
                    <button type="button" aria-pressed={!cat && !q && !tag} className={!cat && !q && !tag ? "now" : undefined} onClick={() => only("all", "1")}>All photos</button>
                    {cats.map((c) => <button key={c.id} type="button" aria-pressed={cat === c.id} className={cat === c.id ? "now" : undefined} onClick={() => only("cat", c.id)}>{c.name}</button>)}
                  </div>
                  <ChosenFilters {...pick} onClear={() => change((p) => { p.delete("shape"); p.delete("colour"); p.set("all", "1"); })} />
                </>
              )} />
          )}
        </>
      )}
    </main>
  );
}

function PictureResult({ pic, onClose }: { pic: Pic; onClose: () => void }) {
  const { page } = useShop();
  const none = pic.state === "ready" && !pic.rows.length;
  return (
    <section className="sec res" aria-live="polite">
      <header>
        <div className="flex items-center gap-4">
          <OptimizedImage src={pic.url} alt="Your picture" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
          <div>
            <h1>{pic.state === "busy" ? "Looking for your picture…" : pic.state === "error" ? "Search with a picture did not work" : pic.same ? "We found your picture" : none ? page.words.none : "Photos like your picture"}</h1>
            <p>{pic.state === "error" ? pic.message : pic.state === "ready" && pic.same ? "The same photo is first, then photos that look like it." : pic.state === "ready" && !none ? "The closest photos on sale come first, by colours and shape." : ""}</p>
          </div>
        </div>
        <Button variant="secondary" size="icon" aria-label="Close picture search" className="h-11 w-11 shrink-0" onClick={onClose}><X /></Button>
      </header>
      {pic.state === "busy" ? <GallerySkeleton /> : pic.state === "ready" ? <PhotoWall rows={pic.rows} /> : null}
    </section>
  );
}
