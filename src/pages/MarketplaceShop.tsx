/**
 * /marketplace — the Photo Marketplace shop (design approved by the Owner, 28 Dec 2026; SQL 20261228_8160 and 8170).
 *
 * Without a search: the front page an admin edits (ShopHome). With one: the results. The address keeps the search
 * (?q=, ?tag=, ?cat=, ?sort=, ?shape=, ?colour=, ?all=1) so a link can be shared. The database decides who may see the
 * shop (mp_shop_open: switch Everyone → anyone, Selected → listed members, admins always).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChosenFilters, FilterPanel, FilterSheet } from "@/components/marketplace/ShopFilters";
import { GallerySkeleton, MP_PAGE, ShopClosed } from "@/components/marketplace/ShopParts";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import { photosWord, ShopHome, shownCats, useShopCats } from "@/components/marketplace/ShopHome";
import { ShopSearch } from "@/components/marketplace/ShopSearch";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsMobile } from "@/hooks/core/use-mobile";
import { marketErrorText } from "@/lib/marketplace/api";
import { pictureUrl } from "@/lib/marketplace/page";
import { readPicture } from "@/lib/marketplace/picture";
import {
  asColour, asShape, noteSearch, ShopClosedError, shopByPicture, shopPhotos, shopTags, shopTopWords, SORT_WORDS,
  type ShopPhoto, type ShopSort, useShopNoindex,
} from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

const SORTS = Object.keys(SORT_WORDS) as ShopSort[];
const SHAPES = [[null, "All"], ["landscape", "Wide"], ["portrait", "Tall"]] as const;
/** Any of these in the address means "show photos", not the front page. */
const RESULT_KEYS = ["q", "tag", "cat", "shape", "colour", "all"];

type Load = { state: "loading" } | { state: "closed" } | { state: "error"; message: string } | { state: "ready"; rows: ShopPhoto[]; total: number };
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
  const sortParam = params.get("sort") as ShopSort | null;
  const sort: ShopSort = sortParam && SORTS.includes(sortParam) ? sortParam : "new";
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
            <Results key={user?.id ?? "guest"} query={{ q, tag, cat, sort, shape, colour }} title={q ? `“${q}”` : tag ? tag.charAt(0).toUpperCase() + tag.slice(1) : page.cats.find((c) => c.id === cat)?.name ?? "All photos"}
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

interface Query { q: string; tag: string | null; cat: string | null; sort: ShopSort; shape: ReturnType<typeof asShape>; colour: ReturnType<typeof asColour> }

function Results({ query, title, tools, filters, onAll }: { query: Query; title: string; tools: React.ReactNode; filters: (total: number | null) => React.ReactNode; onAll: () => void }) {
  const { page } = useShop();
  const { user } = useAuth();
  const { q, tag, cat, sort, shape, colour } = query;
  const ask = useMemo(() => ({ q, tag, cat, sort, shape, colour }), [q, tag, cat, sort, shape, colour]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const turn = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mine = ++turn.current;
    setLoad((l) => (l.state === "ready" ? l : { state: "loading" }));
    shopPhotos({ ...ask, offset: 0 }).then(
      (r) => { if (mine === turn.current) setLoad({ state: "ready", ...r }); },
      (e) => { if (mine === turn.current) setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) }); });
  }, [ask]);

  // counted once per finished search, for Admin → Search ("searched, but nothing found")
  const noted = useRef("");
  useEffect(() => {
    if (!user || !ask.q || load.state !== "ready" || noted.current === ask.q) return;
    noted.current = ask.q;
    noteSearch(ask.q, load.total > 0);
  }, [user, ask.q, load]);

  const canMore = load.state === "ready" && load.rows.length < load.total && load.rows.length < 5000;
  const showMore = useCallback(async () => {
    if (load.state !== "ready" || more) return;
    const mine = turn.current;
    setMore(true);
    try {
      const r = await shopPhotos({ ...ask, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      if (mine === turn.current) setLoad({ state: "ready", rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.total });
    } catch (e) {
      if (mine === turn.current) setLoad({ state: "error", message: marketErrorText(e) });
    } finally { setMore(false); }
  }, [load, more, ask]);

  // more photos arrive on their own as the end comes near (the button stays for keyboards)
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void showMore(); }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [canMore, showMore]);

  return (
    <section className="sec res" aria-labelledby="mps-res">
      <header>
        <div><h1 id="mps-res">{title}</h1><p aria-live="polite">{load.state === "ready" ? photosWord(load.total) : " "}</p></div>
        {tools}
      </header>
      {filters(load.state === "ready" ? load.total : null)}
      {load.state === "closed" && <p>{page.words.closed}</p>}
      {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
      {load.state === "loading" && <div aria-busy="true"><span className="sr-only" role="status">Loading photos</span><GallerySkeleton /></div>}
      {load.state === "ready" && (load.rows.length ? <PhotoWall rows={load.rows} eager={6} /> : (
        <div className="none"><Search size={34} aria-hidden /><h2>{page.words.none}</h2><p>{page.words.noneLine}</p><button type="button" className="main" onClick={onAll}>All photos</button></div>
      ))}
      {canMore && (
        <div ref={sentinel} className="mt-10 flex justify-center">
          <Button variant="secondary" className="h-11 px-7" onClick={() => void showMore()} disabled={more}>{more && <Loader2 className="animate-spin" />} Show more photos</Button>
        </div>
      )}
    </section>
  );
}

function PictureResult({ pic, onClose }: { pic: Pic; onClose: () => void }) {
  const { page } = useShop();
  const none = pic.state === "ready" && !pic.rows.length;
  return (
    <section className="sec res" aria-live="polite">
      <header>
        <div className="flex items-center gap-4">
          <img src={pic.url} alt="Your picture" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
          <div>
            <h1>{pic.state === "busy" ? "Looking for your picture…" : pic.state === "error" ? "Search with a picture did not work" : pic.same ? "We found your picture" : none ? page.words.none : "Photos like your picture"}</h1>
            <p>{pic.state === "error" ? pic.message : pic.state === "ready" && pic.same ? "The same photo is first, then photos that look like it." : pic.state === "ready" && !none ? "Matched by colours and shape." : ""}</p>
          </div>
        </div>
        <Button variant="secondary" size="icon" aria-label="Close picture search" className="h-11 w-11 shrink-0" onClick={onClose}><X /></Button>
      </header>
      {pic.state === "busy" ? <GallerySkeleton /> : pic.state === "ready" ? <PhotoWall rows={pic.rows} /> : null}
    </section>
  );
}
